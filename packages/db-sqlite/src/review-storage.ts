import { Effect, Layer, Schema } from "effect";
import { Migrator, SqlClient } from "effect/sql";
import { SqliteClient, SqliteMigrator } from "@effect/sql-sqlite-node";
import { Caller, NotesStore, StorageFailure } from "@repo/core/contract";
import { Outcome, reviewKey, ReviewState, ReviewStore, ReviewUnavailable } from "@repo/core/review";
import type { CanRename, Decision, ReviewRequest, ReviewerId } from "@repo/core/review";
import { applyDecision, authorizeDecision } from "@repo/core/review-handlers";
import { sqliteLayer } from "./notes.ts";
import { reviewMigrations } from "./review-migrations.ts";

// Effect Cluster manages its own message schema in a dedicated file.
export const reviewStorage = (filename: string) => SqliteClient.layer({ filename });

const migrate = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* SqliteMigrator.run({ loader: reviewMigrations, table: "review_migrations" });
      const applied =
        yield* sql`SELECT migration_id, name FROM review_migrations ORDER BY migration_id`;
      const known = yield* reviewMigrations;
      if (
        !Schema.is(Schema.Array(Schema.Struct({ migration_id: Schema.Int, name: Schema.String })))(
          applied,
        ) ||
        applied.length !== known.length ||
        applied.some(
          ({ migration_id, name }, i) => migration_id !== known[i]?.[0] || name !== known[i]?.[1],
        )
      ) {
        return yield* new Migrator.MigrationError({
          kind: "BadState",
          message: "Unsupported review history.",
        });
      }
      yield* sql`SELECT proposal, decision, outcome FROM rename_reviews LIMIT 0`;
    }),
  );
});

const failed = () => new StorageFailure({ message: "The local review operation failed." });
const decode = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ state: ReviewState })));

export const reviewDatabase = (filename: string, canRename: CanRename) =>
  Layer.effect(
    ReviewStore,
    Effect.gen(function* () {
      yield* migrate;
      const sql = yield* SqlClient.SqlClient;
      const notes = yield* NotesStore;
      const read = (proposal: ReviewRequest) =>
        sql`SELECT coalesce(outcome, decision, 'Requested') AS state FROM rename_reviews
          WHERE proposal = ${reviewKey(proposal)}`.pipe(
          Effect.flatMap(decode),
          Effect.map((rows) => rows.at(0)?.state ?? ("Unknown" as const)),
          Effect.mapError(failed),
          Effect.withTracerEnabled(false),
        );

      const accept = (proposal: ReviewRequest, actor: ReviewerId, decision: Decision) =>
        sql
          .withTransaction(
            Effect.gen(function* () {
              yield* authorizeDecision(proposal, actor, decision, canRename);
              const accepted = yield* sql`UPDATE rename_reviews SET decision = ${decision}
          WHERE proposal = ${reviewKey(proposal)} AND decision IS NULL AND outcome IS NULL
          RETURNING decision`;
              if (accepted.length !== 1) {
                return yield* new ReviewUnavailable();
              }
              return decision;
            }),
          )
          .pipe(
            Effect.catchTag("SqlError", () => Effect.fail(failed())),
            Effect.withTracerEnabled(false),
          );

      // sqliteLayer supplies both services. renameNote's nested transaction is
      // a savepoint on this same connection, so receipt failure rolls it back.
      const apply = (proposal: ReviewRequest) =>
        sql
          .withTransaction(
            Effect.gen(function* () {
              const state = yield* read(proposal);
              if (state === "Unknown") {
                return yield* new ReviewUnavailable();
              }
              if (Schema.is(Outcome)(state)) {
                return state;
              }
              const outcome = yield* applyDecision(proposal, state, canRename).pipe(
                Effect.provideService(Caller, { source: "review" }),
                Effect.provideService(NotesStore, notes),
              );
              const saved = yield* sql`UPDATE rename_reviews SET outcome = ${outcome}
          WHERE proposal = ${reviewKey(proposal)} AND outcome IS NULL RETURNING outcome`;
              if (saved.length !== 1) {
                return yield* failed();
              }
              return outcome;
            }),
          )
          .pipe(
            Effect.catchTag("SqlError", () => Effect.fail(failed())),
            Effect.withTracerEnabled(false),
          );

      return ReviewStore.of({
        request: (proposal) =>
          sql`INSERT INTO rename_reviews (proposal) VALUES (${reviewKey(proposal)})
          ON CONFLICT (proposal) DO NOTHING`.pipe(
            Effect.asVoid,
            Effect.mapError(failed),
            Effect.withTracerEnabled(false),
          ),
        read,
        accept,
        apply,
      });
    }),
  ).pipe(Layer.provide(sqliteLayer(filename)));
