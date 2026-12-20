import { Cause, Clock, Effect, Option, Predicate, Schema } from "effect";
import { DurableClock, DurableDeferred } from "effect/workflow";
import { StorageFailure } from "./contract.ts";
import { renameNote } from "./notes.ts";
import {
  humanDecision,
  Decision,
  Outcome,
  reviewRename,
  ReviewStore,
  reviewTools,
  ReviewUnavailable,
} from "./review.ts";
import type {
  CanRename,
  ReviewerId,
  ReviewRequest,
  ReviewOperations,
  ReviewState,
} from "./review.ts";

// Both checks run inside the writer transaction after acquiring the lock.
export const authorizeDecision = Effect.fnUntraced(function* (
  proposal: ReviewRequest,
  actor: ReviewerId,
  decision: Decision,
  canRename: CanRename,
) {
  if (
    actor !== proposal.reviewer ||
    (decision === "Approved" && !canRename(proposal)) ||
    (yield* Clock.currentTimeMillis) >= proposal.expiresAt
  ) {
    return yield* new ReviewUnavailable();
  }
});

export const applyDecision = Effect.fnUntraced(function* (
  proposal: ReviewRequest,
  state: Exclude<ReviewState, Outcome>,
  canRename: CanRename,
) {
  const permitted = state === "Approved" && canRename(proposal);
  if ((yield* Clock.currentTimeMillis) >= proposal.expiresAt) {
    return "Expired" as const;
  }
  if (state !== "Approved") {
    return yield* new ReviewUnavailable();
  }
  if (!permitted) {
    return "Denied" as const;
  }
  return yield* renameNote(proposal.noteId, proposal.revision, proposal.title).pipe(
    Effect.as("Renamed" as const),
    Effect.catchTags({
      NoteNotFound: () => Effect.succeed("Missing" as const),
      RevisionConflict: () => Effect.succeed("Stale" as const),
      InvalidTitle: () => Effect.fail(new ReviewUnavailable()),
    }),
  );
});

export const reviewWorkflow = reviewRename.toLayer((proposal) =>
  Effect.gen(function* () {
    const store = yield* ReviewStore;
    const remaining = proposal.expiresAt - (yield* Clock.currentTimeMillis);
    if (remaining > 0) {
      yield* DurableDeferred.raceAll({
        name: "ReviewDeadline",
        success: Schema.Union([Decision, Schema.Literal("Expired")]),
        error: Schema.Never,
        effects: [
          DurableDeferred.await(humanDecision),
          DurableClock.sleep({ name: "Expiry", duration: remaining, inMemoryThreshold: 0 }).pipe(
            Effect.as("Expired" as const),
          ),
        ],
      });
    }
    // A completion signal wakes the workflow. Only the stored decision authorizes a write.
    return yield* store.apply(proposal);
  }),
);

// Cluster may retry message storage internally. Bound how long a host caller
// waits. A timeout is ambiguous, so reconcile under the same proposal.
const delivery = <A, R>(effect: Effect.Effect<A, never, R>) =>
  effect.pipe(
    Effect.timeout("5 seconds"),
    Effect.mapError(() => new StorageFailure({ message: "Review delivery timed out." })),
    // The Cluster engine promotes persistence errors to defects on execute
    // and poll. Preserve every mixed cause, interruption and unrelated defect.
    Effect.catchCauseIf(
      (cause) =>
        cause.reasons.length > 0 &&
        cause.reasons.every(
          (reason) =>
            Cause.isDieReason(reason) && Predicate.isTagged(reason.defect, "PersistenceError"),
        ),
      () => Effect.fail(new StorageFailure({ message: "Review storage is unavailable." })),
    ),
  );

export const requestReview: ReviewOperations["request"] = Effect.fn("review.request")(function* (
  proposal: ReviewRequest,
) {
  const store = yield* ReviewStore;
  yield* store.request(proposal);
  yield* delivery(reviewRename.execute(proposal, { discard: true }));
  return "Requested" as const;
});

export const reviewStatus: ReviewOperations["status"] = Effect.fn("review.status")(function* (
  proposal: ReviewRequest,
) {
  const store = yield* ReviewStore;
  const state = yield* store.read(proposal);
  if (state === "Unknown" || Schema.is(Outcome)(state)) {
    return state;
  }
  const id = yield* reviewRename.executionId(proposal);
  const result = yield* delivery(reviewRename.poll(id));
  if (Option.isNone(result)) {
    return state;
  }
  const execution = result.value;
  if (execution._tag === "Suspended") {
    if (execution.failed) {
      return "Failed" as const;
    }
    return state === "Requested" ? ("Waiting" as const) : state;
  }
  // The writer may have committed between the first read and the poll.
  // A completed Cluster reply alone is never evidence of a committed rename.
  const receipt = yield* store.read(proposal);
  return Schema.is(Outcome)(receipt) ? receipt : ("Failed" as const);
});

export const reviewHandlers = (proposal: ReviewRequest) =>
  reviewTools.toLayer({
    RequestReview: () => requestReview(proposal),
    ReviewStatus: () => reviewStatus(proposal),
  });

// The host authenticates the actor. Only one decision can win, even if both
// callers observed a suspended workflow before entering the writer.
export const decideReview: ReviewOperations["decide"] = Effect.fn("review.decide")(function* (
  proposal: ReviewRequest,
  actor: ReviewerId,
  decision: Decision,
) {
  if ((yield* reviewStatus(proposal)) !== "Waiting") {
    return yield* new ReviewUnavailable();
  }
  const store = yield* ReviewStore;
  return yield* store.accept(proposal, actor, decision);
});

export const resumeReview: ReviewOperations["resume"] = Effect.fn("review.resume")(function* (
  proposal: ReviewRequest,
) {
  const store = yield* ReviewStore;
  const state = yield* store.read(proposal);
  if (state === "Unknown") {
    return yield* new ReviewUnavailable();
  }
  const id = yield* reviewRename.executionId(proposal);
  const result = yield* delivery(reviewRename.poll(id));
  const execution = Option.getOrUndefined(result);
  if (execution?._tag === "Complete") {
    return;
  }
  if (execution?.failed) {
    return yield* delivery(reviewRename.resume(id));
  }
  if (state === "Requested") {
    return yield* new ReviewUnavailable();
  }
  if (!Schema.is(Decision)(state)) {
    return yield* delivery(reviewRename.resume(id));
  }
  const token = yield* DurableDeferred.tokenFromPayload(humanDecision, {
    workflow: reviewRename,
    payload: proposal,
  });
  yield* delivery(DurableDeferred.succeed(humanDecision, { token, value: state }));
  // A duplicate signal can already be stored after an interrupted delivery.
  // Explicitly wake any remaining suspended run under the same identity.
  yield* delivery(reviewRename.resume(id));
});
