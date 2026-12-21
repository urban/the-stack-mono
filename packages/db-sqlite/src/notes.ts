import { Effect, Layer, Schedule, Schema } from "effect";
import { Migrator, SqlClient } from "effect/sql";
import type { SqlError, Statement } from "effect/sql";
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

// Keep driver messages, SQL text and failed row values out of exported exception events.
const failure = (error: SqlError.SqlError | Schema.SchemaError) =>
  Effect.annotateCurrentSpan(
    "storage.reason",
    error._tag === "SqlError" ? error.reason._tag : "SchemaError",
  ).pipe(
    Effect.andThen(
      Effect.fail(new StorageFailure({ message: "The local database operation failed." })),
    ),
  );
const decode = Schema.decodeUnknownEffect(Schema.Array(Note));
const rows = (statement: Statement.Statement<object>) => statement.pipe(Effect.flatMap(decode));

const StoreLive = Layer.effect(
  NotesStore,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return NotesStore.of({
      list: rows(sql`SELECT id, title, revision FROM notes ORDER BY rowid`).pipe(
        Effect.withTracerEnabled(false),
        Effect.catch(failure),
        Effect.withSpan("sqlite.notes.list"),
      ),
      create: (id, title) =>
        sql
          .withTransaction(
            Effect.gen(function* () {
              yield* sql`INSERT INTO notes (id, title, revision) VALUES (${id}, ${title}, 1)`;
              yield* sql`INSERT INTO note_events (note_id, revision, title) VALUES (${id}, 1, ${title})`;

              return { id, title, revision: NoteRevision.make(1) };
            }),
          )
          .pipe(
            Effect.withTracerEnabled(false),
            Effect.catch(failure),
            Effect.withSpan("sqlite.notes.create"),
          ),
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
              const next = yield* Schema.decodeEffect(NoteRevision)(revision + 1);
              yield* sql`UPDATE notes SET title = ${title}, revision = revision + 1 WHERE id = ${id} AND revision = ${revision}`;
              yield* sql`INSERT INTO note_events (note_id, revision, title) VALUES (${id}, ${next}, ${title})`;

              return { id, title, revision: next };
            }),
          )
          .pipe(
            Effect.withTracerEnabled(false),
            Effect.catchTags({ SqlError: failure, SchemaError: failure }),
            Effect.withSpan("sqlite.notes.rename"),
          ),
    });
  }),
);

const ledger = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ migration_id: Schema.Int, name: Schema.String })),
);

const incompatible = () =>
  new Migrator.MigrationError({
    kind: "BadState",
    message: "Unsupported Notes migration history.",
  });

const checkHistory = Effect.fnUntraced(function* (stage: "before" | "after") {
  const sql = yield* SqlClient.SqlClient;
  const objects = yield* sql`SELECT 1 FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' LIMIT 1`;
  const version = yield* sql`SELECT * FROM pragma_user_version WHERE user_version <> 0`;
  if (version.length !== 0) {
    return yield* incompatible();
  }
  if (objects.length === 0 && stage === "before") {
    return;
  }

  // Effect's migrator compares only the latest id. Require an exact known prefix first.
  const applied =
    yield* sql`SELECT migration_id, name FROM effect_sql_migrations ORDER BY migration_id`.pipe(
      Effect.flatMap(ledger),
    );
  const known = yield* migrations;
  if (
    applied.length === 0 ||
    (stage === "after" && applied.length !== known.length) ||
    applied.some(
      ({ migration_id, name }, index) =>
        migration_id !== known[index]?.[0] || name !== known[index]?.[1],
    )
  ) {
    return yield* incompatible();
  }

  yield* sql`SELECT id, title, revision FROM notes LIMIT 0`;
  yield* sql`SELECT note_id, title, revision FROM note_events LIMIT 0`;
  if (applied.length >= 2) {
    const index = yield* sql`
      SELECT 1 FROM pragma_index_list('note_events')
      WHERE name = 'note_event_history' AND "unique" = 0 AND partial = 0
        AND (SELECT group_concat(name, ',' ORDER BY seqno) FROM pragma_index_info('note_event_history')) = 'note_id,revision'
    `;
    if (index.length !== 1) {
      return yield* incompatible();
    }
  }
}, Effect.mapError(incompatible));

const migrate = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Reserve the writer before inspecting the file, including on simultaneous first launch.
  yield* sql.withTransaction(
    checkHistory("before").pipe(
      Effect.andThen(SqliteMigrator.run({ loader: migrations })),
      // A ledger constraint failure can look like a concurrent migration to the driver.
      Effect.andThen(checkHistory("after")),
    ),
  );
  // Delay the persistent journal switch until the file is known to be compatible.
  // Two simultaneous first launches can collide here without invoking SQLite’s busy handler.
  yield* sql`PRAGMA journal_mode = WAL`.pipe(
    Effect.retry({
      times: 2,
      schedule: Schedule.spaced("10 millis"),
      while: (error) => error.reason._tag === "LockTimeoutError",
    }),
  );
});

export const sqliteLayer = (filename: string) => {
  const database = SqliteClient.layer({ filename, busyTimeout: "1 second", disableWAL: true });

  const ready = Layer.effectDiscard(migrate).pipe(Layer.provideMerge(database));

  return StoreLive.pipe(Layer.provideMerge(ready));
};
