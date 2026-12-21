import { NoteId, NoteRevision } from "@repo/core/contract";
import { Effect, Layer, ManagedRuntime } from "effect";
import { SqlClient } from "effect/sql";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import { notesTestLayer } from "@repo/core/testing";
import { Caller } from "@repo/core/contract";
import { createNote, listNotes, renameNote } from "@repo/core";
import { sqliteLayer } from "./notes.ts";

const sqlite = (filename: string) =>
  sqliteLayer(filename).pipe(Layer.provideMerge(Layer.succeed(Caller, { source: "test" })));

const open = (filename: string) => ManagedRuntime.make(sqlite(filename));

test.each(["memory", "sqlite"])(
  "%s preserves identity, acceptance order and conflicts",
  async (provider) => {
    const directory = mkdtempSync(join(tmpdir(), "stack-store-"));
    const layer =
      provider === "memory" ? notesTestLayer() : sqlite(join(directory, "notes.sqlite"));
    try {
      await Effect.gen(function* () {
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
      }).pipe(Effect.provide(layer), Effect.runPromise);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  },
);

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

test("a fresh database commits each audit event with its note and reopens without replay", async () => {
  const directory = mkdtempSync(join(tmpdir(), "stack-sqlite-"));
  const filename = join(directory, "notes.sqlite");
  let runtime = open(filename);

  try {
    const note = await runtime.runPromise(createNote(NoteId.make("one"), "  Saved "));
    expect(await runtime.runPromise(history)).toEqual(applied);
    await runtime.runPromise(renameNote(note.id, NoteRevision.make(1), " Renamed  "));
    expect(
      await runtime.runPromise(Effect.flip(renameNote(note.id, NoteRevision.make(1), "Stale"))),
    ).toMatchObject({
      _tag: "RevisionConflict",
      current: { id: "one", title: "Renamed", revision: 2 },
    });
    await runtime.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`CREATE TRIGGER reject_audit BEFORE INSERT ON note_events BEGIN SELECT RAISE(ABORT, 'fixture'); END`;
      }),
    );
    expect(
      (await runtime.runPromise(Effect.flip(createNote(NoteId.make("rollback"), "Not persisted"))))
        ._tag,
    ).toBe("StorageFailure");
    expect(
      (
        await runtime.runPromise(
          Effect.flip(renameNote(note.id, NoteRevision.make(2), "Not persisted")),
        )
      )._tag,
    ).toBe("StorageFailure");
    expect(await runtime.runPromise(listNotes)).toEqual([
      { id: "one", title: "Renamed", revision: 2 },
    ]);
    await runtime.dispose();
    // Leaving WAL requires exclusive access. A leaked connection would block it.
    {
      using probe = new DatabaseSync(filename);
      expect(probe.prepare("PRAGMA journal_mode = DELETE").get()).toEqual({
        journal_mode: "delete",
      });
    }
    runtime = open(filename);
    expect(await runtime.runPromise(listNotes)).toEqual([
      { id: "one", title: "Renamed", revision: 2 },
    ]);
    expect(await runtime.runPromise(events)).toEqual([
      { note_id: "one", revision: 1, title: "Saved" },
      { note_id: "one", revision: 2, title: "Renamed" },
    ]);
    expect(await runtime.runPromise(history)).toEqual(applied);
  } finally {
    await runtime.dispose();
    rmSync(directory, { recursive: true, force: true });
  }
});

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

test("upgrading v1 indexes event history while preserving notes and past revisions", async () => {
  const directory = mkdtempSync(join(tmpdir(), "stack-upgrade-"));
  const filename = join(directory, "notes.sqlite");
  const runtime = open(filename);
  try {
    seedVersionOne(filename);
    expect(await runtime.runPromise(listNotes)).toEqual([
      { id: "existing", title: "Second", revision: 2 },
    ]);
    expect(await runtime.runPromise(history)).toEqual(applied);
    expect(
      await runtime.runPromise(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          return yield* sql`SELECT name FROM pragma_index_info('note_event_history') ORDER BY seqno`;
        }),
      ),
    ).toEqual([{ name: "note_id" }, { name: "revision" }]);
    await runtime.runPromise(renameNote(NoteId.make("existing"), NoteRevision.make(2), "Third"));
    expect(await runtime.runPromise(events)).toEqual([
      { note_id: "existing", revision: 1, title: "First" },
      { note_id: "existing", revision: 2, title: "Second" },
      { note_id: "existing", revision: 3, title: "Third" },
    ]);
  } finally {
    await runtime.dispose();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("a failed migration blocks the store even when the old notes table is readable", async () => {
  const directory = mkdtempSync(join(tmpdir(), "stack-blocked-"));
  const filename = join(directory, "notes.sqlite");
  const runtime = open(filename);
  try {
    seedVersionOne(filename);
    const db = new DatabaseSync(filename);
    try {
      db.exec("CREATE INDEX note_event_history ON note_events (title)");
      await expect(runtime.runPromise(listNotes)).rejects.toThrow(/migration/i);
      expect(db.prepare("SELECT migration_id FROM effect_sql_migrations").all()).toEqual([
        { migration_id: 1 },
      ]);
      expect(db.prepare("SELECT title FROM notes").all()).toEqual([{ title: "Second" }]);
    } finally {
      db.close();
    }
  } finally {
    await runtime.dispose();
    rmSync(directory, { recursive: true, force: true });
  }
});

test.each([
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
])("startup rejects %s without changing the schema", async (_, damage) => {
  const directory = mkdtempSync(join(tmpdir(), "stack-history-"));
  const filename = join(directory, "notes.sqlite");
  const runtime = open(filename);
  try {
    seedVersionOne(filename);
    using db = new DatabaseSync(filename);
    db.exec(damage);
    const schema = () => db.prepare("SELECT sql FROM sqlite_schema ORDER BY name").all();
    const before = schema();
    const journal = db.prepare("PRAGMA journal_mode").get();
    await expect(runtime.runPromise(Effect.void)).rejects.toThrow(/migration/i);
    expect(schema()).toEqual(before);
    expect(db.prepare("PRAGMA journal_mode").get()).toEqual(journal);
  } finally {
    await runtime.dispose();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("invalid stored data fails decoding before a note can leave the provider", async () => {
  const directory = mkdtempSync(join(tmpdir(), "stack-invalid-"));
  const filename = join(directory, "notes.sqlite");
  const runtime = open(filename);
  try {
    seedVersionOne(filename);
    const db = new DatabaseSync(filename);
    try {
      db.exec("UPDATE notes SET title = '   '");
    } finally {
      db.close();
    }
    const failure = await runtime.runPromise(Effect.flip(listNotes));
    expect(failure._tag).toBe("StorageFailure");
  } finally {
    await runtime.dispose();
    rmSync(directory, { recursive: true, force: true });
  }
});
