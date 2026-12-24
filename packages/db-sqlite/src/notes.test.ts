import { NoteId, NoteRevision } from "@repo/core/contract";
import { Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "@effect/vitest";
import { notesTestLayer } from "@repo/core/testing";
import { Caller } from "@repo/core/contract";
import { createNote, listNotes, renameNote } from "@repo/core";
import { sqliteLayer } from "./notes.ts";

const sqlite = (filename: string) =>
  sqliteLayer(filename).pipe(Layer.provideMerge(Layer.succeed(Caller, { source: "test" })));

const databaseFile = Effect.acquireRelease(
  Effect.sync(() => mkdtempSync(join(tmpdir(), "stack-sqlite-"))),
  (directory) => Effect.sync(() => rmSync(directory, { recursive: true, force: true })),
).pipe(Effect.map((directory) => join(directory, "notes.sqlite")));

const open = (filename: string) =>
  Layer.build(sqlite(filename)).pipe(Effect.map((context) => Effect.provideContext(context)));

for (const provider of ["memory", "sqlite"]) {
  it.effect(`${provider} preserves identity, acceptance order and conflicts`, () =>
    Effect.gen(function* () {
      const layer = provider === "memory" ? notesTestLayer() : sqlite(yield* databaseFile);
      const services = yield* Layer.build(layer);
      yield* Effect.gen(function* () {
        const first = yield* createNote(NoteId.make("b"), " First ");
        expect(yield* Effect.flip(createNote(NoteId.make("bad"), "lone\ud800"))).toMatchObject({
          _tag: "InvalidTitle",
          message: "Use a title with valid Unicode text.",
        });
        expect((yield* Effect.flip(renameNote(first.id, first.revision, "lone\udfff")))._tag).toBe(
          "InvalidTitle",
        );
        const second = yield* createNote(NoteId.make("a"), "Second");
        expect((yield* Effect.flip(createNote(first.id, "Duplicate")))._tag).toBe("StorageFailure");
        expect(
          (yield* Effect.flip(renameNote(NoteId.make("unknown"), first.revision, "Draft")))._tag,
        ).toBe("NoteNotFound");
        const current = yield* renameNote(first.id, first.revision, " Saved ");
        expect(current).toEqual({ id: "b", revision: 2, title: "Saved" });
        expect(yield* Effect.flip(renameNote(first.id, first.revision, "Stale"))).toMatchObject({
          _tag: "RevisionConflict",
          current,
        });
        expect(yield* listNotes).toEqual([current, second]);
        yield* createNote(NoteId.make("note-📔"), "Roadmap 🎯");
        expect(yield* listNotes).toContainEqual({
          id: "note-📔",
          title: "Roadmap 🎯",
          revision: 1,
        });
      }).pipe(Effect.provideContext(services));
    }),
  );
}

const events = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql`SELECT note_id, revision, title FROM note_events ORDER BY rowid`;
});

const history = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql`SELECT migration_id, name FROM effect_sql_migrations ORDER BY migration_id`;
});

const applied = [
  { migration_id: 1, name: "notes" },
  { migration_id: 2, name: "event_history" },
];

it.effect(
  "a fresh database commits each audit event with its note and reopens without replay",
  () =>
    Effect.gen(function* () {
      const filename = yield* databaseFile;
      yield* Effect.scoped(
        Effect.gen(function* () {
          const run = yield* open(filename);
          const note = yield* run(createNote(NoteId.make("one"), "  Saved "));
          expect(yield* run(history)).toEqual(applied);
          yield* run(renameNote(note.id, NoteRevision.make(1), " Renamed  "));
          expect(
            yield* run(Effect.flip(renameNote(note.id, NoteRevision.make(1), "Stale"))),
          ).toMatchObject({
            _tag: "RevisionConflict",
            current: { id: "one", title: "Renamed", revision: 2 },
          });
          yield* run(
            Effect.gen(function* () {
              const sql = yield* SqlClient.SqlClient;
              yield* sql`CREATE TRIGGER reject_audit BEFORE INSERT ON note_events BEGIN SELECT RAISE(ABORT, 'fixture'); END`;
            }),
          );
          expect(
            (yield* run(Effect.flip(createNote(NoteId.make("rollback"), "Not persisted"))))._tag,
          ).toBe("StorageFailure");
          expect(
            (yield* run(Effect.flip(renameNote(note.id, NoteRevision.make(2), "Not persisted"))))
              ._tag,
          ).toBe("StorageFailure");
          expect(yield* run(listNotes)).toEqual([{ id: "one", title: "Renamed", revision: 2 }]);
        }),
      );
      // Leaving WAL requires exclusive access. A leaked connection would block it.
      {
        using probe = new DatabaseSync(filename);
        expect(probe.prepare("PRAGMA journal_mode = DELETE").get()).toEqual({
          journal_mode: "delete",
        });
      }
      const run = yield* open(filename);
      expect(yield* run(listNotes)).toEqual([{ id: "one", title: "Renamed", revision: 2 }]);
      expect(yield* run(events)).toEqual([
        { note_id: "one", revision: 1, title: "Saved" },
        { note_id: "one", revision: 2, title: "Renamed" },
      ]);
      expect(yield* run(history)).toEqual(applied);
    }),
);

// A frozen v1 database keeps this upgrade independent of today's migration code.
const seedVersionOne = (filename: string) => {
  const db = new DatabaseSync(filename);
  try {
    db.exec(`
      CREATE TABLE effect_sql_migrations (migration_id INTEGER PRIMARY KEY NOT NULL, created_at DATETIME NOT NULL DEFAULT current_timestamp, name VARCHAR(255) NOT NULL);
      INSERT INTO effect_sql_migrations (migration_id, name) VALUES (1, 'notes');
      CREATE TABLE notes (id TEXT PRIMARY KEY NOT NULL, title TEXT NOT NULL, revision INTEGER NOT NULL CHECK (revision > 0));
      CREATE TABLE note_events (note_id TEXT NOT NULL, revision INTEGER NOT NULL, title TEXT NOT NULL);
      INSERT INTO notes VALUES ('existing', 'Second', 2);
      INSERT INTO note_events VALUES ('existing', 1, 'First'), ('existing', 2, 'Second');
    `);
  } finally {
    db.close();
  }
};

it.effect("upgrading v1 indexes event history while preserving notes and past revisions", () =>
  Effect.gen(function* () {
    const filename = yield* databaseFile;
    seedVersionOne(filename);
    const run = yield* open(filename);
    expect(yield* run(listNotes)).toEqual([{ id: "existing", title: "Second", revision: 2 }]);
    expect(yield* run(history)).toEqual(applied);
    expect(
      yield* run(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          return yield* sql`SELECT name FROM pragma_index_info('note_event_history') ORDER BY seqno`;
        }),
      ),
    ).toEqual([{ name: "note_id" }, { name: "revision" }]);
    yield* run(renameNote(NoteId.make("existing"), NoteRevision.make(2), "Third"));
    expect(yield* run(events)).toEqual([
      { note_id: "existing", revision: 1, title: "First" },
      { note_id: "existing", revision: 2, title: "Second" },
      { note_id: "existing", revision: 3, title: "Third" },
    ]);
  }),
);

it.effect("a failed migration blocks the store even when the old notes table is readable", () =>
  Effect.gen(function* () {
    const filename = yield* databaseFile;
    seedVersionOne(filename);
    const db = yield* Effect.acquireDisposable(Effect.sync(() => new DatabaseSync(filename)));
    db.exec("CREATE INDEX note_event_history ON note_events (title)");
    const failure = yield* Effect.flip(Effect.flatMap(open(filename), (run) => run(listNotes)));
    expect(failure.message).toMatch(/migration/i);
    expect(db.prepare("SELECT migration_id FROM effect_sql_migrations").all()).toEqual([
      { migration_id: 1 },
    ]);
    expect(db.prepare("SELECT title FROM notes").all()).toEqual([{ title: "Second" }]);
  }),
);

for (const [issue, damage] of [
  [
    "future ID",
    `CREATE INDEX note_event_history ON note_events (note_id, revision);
    INSERT INTO effect_sql_migrations (migration_id, name) VALUES (2, 'event_history'), (75, 'future')`,
  ],
  [
    "ledger with no timestamp default",
    `DROP TABLE effect_sql_migrations;
    CREATE TABLE effect_sql_migrations (migration_id INTEGER PRIMARY KEY NOT NULL, created_at DATETIME NOT NULL, name VARCHAR(255) NOT NULL);
    INSERT INTO effect_sql_migrations VALUES (1, current_timestamp, 'notes')`,
  ],
  ["foreign version", "PRAGMA user_version = 1"],
  ["wrong name", "UPDATE effect_sql_migrations SET name = 'unknown'"],
  [
    "gap",
    `CREATE INDEX note_event_history ON note_events (note_id, revision);
    UPDATE effect_sql_migrations SET migration_id = 2, name = 'event_history'`,
  ],
  ["missing ledger", "DROP TABLE effect_sql_migrations"],
  [
    "unknown database",
    "DROP TABLE effect_sql_migrations; DROP TABLE notes; DROP TABLE note_events; CREATE TABLE unrelated (id INT)",
  ],
  [
    "missing index",
    "INSERT INTO effect_sql_migrations (migration_id, name) VALUES (2, 'event_history')",
  ],
] as const) {
  it.effect(`startup rejects ${issue} without changing the schema`, () =>
    Effect.gen(function* () {
      const filename = yield* databaseFile;
      seedVersionOne(filename);
      const db = yield* Effect.acquireDisposable(Effect.sync(() => new DatabaseSync(filename)));
      db.exec(damage);
      const schema = () => db.prepare("SELECT sql FROM sqlite_schema ORDER BY name").all();
      const before = schema();
      const journal = db.prepare("PRAGMA journal_mode").get();
      const failure = yield* Effect.flip(open(filename));
      expect(failure.message).toMatch(/migration/i);
      expect(schema()).toEqual(before);
      expect(db.prepare("PRAGMA journal_mode").get()).toEqual(journal);
    }),
  );
}

it.effect("invalid stored data fails decoding before a note can leave the provider", () =>
  Effect.gen(function* () {
    const filename = yield* databaseFile;
    seedVersionOne(filename);
    const db = new DatabaseSync(filename);
    try {
      db.exec("UPDATE notes SET title = '   '");
    } finally {
      db.close();
    }
    const run = yield* open(filename);
    const failure = yield* run(Effect.flip(listNotes));
    expect(failure._tag).toBe("StorageFailure");
  }),
);
