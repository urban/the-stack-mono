import { Clock, Effect, Exit, Option, Schema } from "effect";
import { DurableClock, DurableDeferred } from "effect/workflow";
import { humanDecision, Outcome, reviewRename, reviewTools, ReviewUnavailable } from "./review.ts";
import type { Decision, ReviewerId, ReviewRequest, ReviewOperations } from "./review.ts";

export const reviewWorkflow = reviewRename.toLayer((proposal) =>
  Effect.gen(function* () {
    const remaining = proposal.expiresAt - (yield* Clock.currentTimeMillis);
    if (remaining <= 0) {
      return "Expired" as const;
    }
    return yield* DurableDeferred.raceAll({
      name: "ReviewDeadline",
      success: Outcome,
      error: Schema.Never,
      effects: [
        DurableDeferred.await(humanDecision),
        DurableClock.sleep({ name: "Expiry", duration: remaining, inMemoryThreshold: 0 }).pipe(
          Effect.as("Expired" as const),
        ),
      ],
    });
  }),
);

export const reviewStatus: ReviewOperations["status"] = Effect.fn("review.status")(function* (
  proposal: ReviewRequest,
) {
  const id = yield* reviewRename.executionId(proposal);
  const result = yield* reviewRename.poll(id);
  if (Option.isNone(result)) {
    return "Unknown" as const;
  }
  const state = result.value;
  if (state._tag === "Suspended") {
    return state.failed ? ("Failed" as const) : ("Waiting" as const);
  }
  return Exit.isSuccess(state.exit) ? state.exit.value : ("Failed" as const);
});

export const reviewHandlers = (proposal: ReviewRequest) =>
  reviewTools.toLayer({
    RequestReview: () =>
      reviewRename.execute(proposal, { discard: true }).pipe(Effect.as("Requested" as const)),
    ReviewStatus: () => reviewStatus(proposal),
  });

// Only the trusted host can call this with the authenticated human's identity.
// The persisted workflow result is authoritative, including after duplicate delivery.
export const decideReview: ReviewOperations["decide"] = Effect.fn("review.decide")(function* (
  proposal: ReviewRequest,
  actor: typeof ReviewerId.Type,
  decision: typeof Decision.Type,
) {
  if (
    actor !== proposal.reviewer ||
    (yield* reviewStatus(proposal)) !== "Waiting" ||
    (yield* Clock.currentTimeMillis) >= proposal.expiresAt
  ) {
    return yield* new ReviewUnavailable();
  }
  const token = yield* DurableDeferred.tokenFromPayload(humanDecision, {
    workflow: reviewRename,
    payload: proposal,
  });
  yield* DurableDeferred.succeed(humanDecision, { token, value: decision });
});
