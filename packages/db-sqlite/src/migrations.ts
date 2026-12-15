import { Effect } from "effect";
import { Migrator, SqlClient } from "effect/sql";

export const migrations = Migrator.fromRecord({
  "001_notes": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE notes (id TEXT PRIMARY KEY NOT NULL, title TEXT NOT NULL, revision INTEGER NOT NULL CHECK (revision > 0))`;
    yield* sql`CREATE TABLE note_events (note_id TEXT NOT NULL, revision INTEGER NOT NULL, title TEXT NOT NULL)`;
  }),
  "002_event_history": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE INDEX note_event_history ON note_events (note_id, revision)`;
  }),
});
