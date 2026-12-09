import { Effect, Exit, Layer, ManagedRuntime } from "effect";
import { SqlClient } from "effect/sql";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { Caller } from "@stack/core/contract";
import { createNote, listNotes, renameNote } from "@stack/core";
import { sqliteLayer } from "./notes.ts";

test("file-backed SQLite migrates, rolls back audit failure, detects conflicts, reopens, and releases", async () => {
  const directory = mkdtempSync(join(tmpdir(), "stack-sqlite-"));
  const filename = join(directory, "notes.sqlite");

  const open = () =>
    ManagedRuntime.make(
      sqliteLayer(filename).pipe(Layer.provideMerge(Layer.succeed(Caller, { source: "test" }))),
    );

  let runtime = open();

  try {
    const note = await runtime.runPromise(createNote("one", "Saved"));
    await runtime.runPromise(renameNote(note.id, 1, "Renamed"));
    expect(Exit.isFailure(await runtime.runPromiseExit(renameNote(note.id, 1, "Stale")))).toBe(
      true,
    );
    await runtime.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`CREATE TRIGGER reject_audit BEFORE INSERT ON note_events WHEN NEW.note_id = 'rollback' BEGIN SELECT RAISE(ABORT, 'fixture'); END`;
      }),
    );
    expect(
      Exit.isFailure(await runtime.runPromiseExit(createNote("rollback", "Not persisted"))),
    ).toBe(true);
    expect(await runtime.runPromise(listNotes)).toEqual([
      { id: "one", title: "Renamed", revision: 2 },
    ]);
    await runtime.dispose();
    runtime = open();
    expect(await runtime.runPromise(listNotes)).toEqual([
      { id: "one", title: "Renamed", revision: 2 },
    ]);
  } finally {
    await runtime.dispose();
    rmSync(directory, { recursive: true, force: true });
  }
});
