import { Effect } from "effect";
import { Migrator, SqlClient } from "effect/sql";

// Opt-in ledger in the Notes file. Preserve the original human decision even if
// permission, the deadline or the current revision later blocks the write.
export const reviewMigrations = Migrator.fromRecord({
  "001_rename_reviews": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE rename_reviews (
      proposal TEXT PRIMARY KEY NOT NULL,
      decision TEXT CHECK (decision IN ('Approved', 'Declined')),
      outcome TEXT CHECK (outcome IN ('Renamed', 'Expired', 'Denied', 'Stale', 'Missing')),
      CHECK (outcome IS NULL OR decision IS 'Approved' OR (decision IS NULL AND outcome = 'Expired'))
    )`;
  }),
});
