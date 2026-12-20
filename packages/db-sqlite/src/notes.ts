import { Effect, Layer, Schema } from "effect";
import { SqlClient } from "effect/sql";
import type { Statement } from "effect/sql";
import { SqliteClient, SqliteMigrator } from "@effect/sql-sqlite-node";
import {
  Note,
  NoteNotFound,
  NoteRevision,
  NotesStore,
  RevisionConflict,
  StorageFailure,
} from "@repo/core/contract";
import { migrations } from "./migrations.ts";

const failure = () => new StorageFailure({ message: "The local database operation failed." });
const decode = Schema.decodeUnknownEffect(Schema.Array(Note));
const rows = (statement: Statement.Statement<object>) =>
  statement.pipe(Effect.flatMap(decode), Effect.mapError(failure));

const StoreLive = Layer.effect(
  NotesStore,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return NotesStore.of({
      list: rows(sql`SELECT id, title, revision FROM notes ORDER BY rowid`).pipe(
        Effect.withSpan("sqlite.notes.list"),
      ),
      create: (id, title) =>
        sql
          .withTransaction(
            Effect.gen(function* () {
              yield* sql`INSERT INTO notes (id, title, revision) VALUES (${id}, ${title}, 1)`.pipe(
                Effect.mapError(failure),
              );
              yield* sql`INSERT INTO note_events (note_id, revision, title) VALUES (${id}, 1, ${title})`.pipe(
                Effect.mapError(failure),
              );

              return { id, title, revision: NoteRevision.make(1) };
            }),
          )
          .pipe(Effect.mapError(failure), Effect.withSpan("sqlite.notes.create")),
      rename: (id, revision, title) =>
        sql
          .withTransaction(
            Effect.gen(function* () {
              const current = (yield* rows(
                sql`SELECT id, title, revision FROM notes WHERE id = ${id}`,
              ))[0];

              if (!current) {
                return yield* new NoteNotFound({ id });
              }

              if (current.revision !== revision) {
                return yield* new RevisionConflict({ current });
              }
              const next = yield* NoteRevision.makeEffect(revision + 1).pipe(
                Effect.mapError(failure),
              );
              yield* sql`UPDATE notes SET title = ${title}, revision = revision + 1 WHERE id = ${id} AND revision = ${revision}`.pipe(
                Effect.mapError(failure),
              );
              yield* sql`INSERT INTO note_events (note_id, revision, title) VALUES (${id}, ${next}, ${title})`.pipe(
                Effect.mapError(failure),
              );

              return { id, title, revision: next };
            }),
          )
          .pipe(
            Effect.catchTag("SqlError", () => Effect.fail(failure())),
            Effect.withSpan("sqlite.notes.rename"),
          ),
    });
  }),
);

export const sqliteLayer = (filename: string) => {
  const database = SqliteClient.layer({ filename, busyTimeout: "1 second" });

  const ready = Layer.effectDiscard(SqliteMigrator.run({ loader: migrations })).pipe(
    Layer.provideMerge(database),
  );

  return StoreLive.pipe(Layer.provideMerge(ready));
};
