import { Schema } from "effect";
import type { Effect } from "effect";
import { Tool, Toolkit } from "effect/ai";
import { DurableDeferred, Workflow, WorkflowEngine } from "effect/workflow";
import { NoteId, NoteRevision, NoteTitle } from "./contract.ts";

export const ReviewerId = Schema.NonEmptyString.pipe(Schema.brand("ReviewerId"));
export const ReviewRequest = Schema.Struct({
  requestId: Schema.NonEmptyString.pipe(Schema.brand("ReviewId")),
  reviewer: ReviewerId,
  noteId: NoteId,
  revision: NoteRevision,
  title: NoteTitle,
  expiresAt: Schema.Int.check(Schema.isGreaterThan(0)),
});
export type ReviewRequest = typeof ReviewRequest.Type;

export const Decision = Schema.Literals(["Approved", "Declined"]);
export const Outcome = Schema.Literals(["Approved", "Declined", "Expired"]);
export const ReviewStatus = Schema.Union([
  Outcome,
  Schema.Literals(["Waiting", "Unknown", "Failed"]),
]);
export class ReviewUnavailable extends Schema.TaggedError<
  ReviewUnavailable,
  { readonly brand: unique symbol }
>()("ReviewUnavailable", {}) {}

export interface ReviewOperations {
  readonly status: (
    proposal: ReviewRequest,
  ) => Effect.Effect<typeof ReviewStatus.Type, never, WorkflowEngine.WorkflowEngine>;
  readonly decide: (
    proposal: ReviewRequest,
    actor: typeof ReviewerId.Type,
    decision: typeof Decision.Type,
  ) => Effect.Effect<void, ReviewUnavailable, WorkflowEngine.WorkflowEngine>;
}

export const humanDecision = DurableDeferred.make("HumanDecision", { success: Decision });

// A change to any reviewed field starts a different execution.
export const reviewRename = Workflow.make("ReviewRename", {
  payload: ReviewRequest,
  idempotencyKey: Schema.encodeSync(Schema.fromJsonString(ReviewRequest)),
  success: Outcome,
});

// The host binds the proposal. The model cannot select the reviewer or submit a decision.
export const reviewTools = Toolkit.make(
  Tool.make("RequestReview", {
    description: "Request a human decision on the current rename proposal.",
    success: Schema.Literal("Requested"),
    dependencies: [WorkflowEngine.WorkflowEngine],
  }),
  Tool.make("ReviewStatus", {
    description:
      "Read the recorded decision for this proposal. The host enforces permission to act.",
    success: ReviewStatus,
    dependencies: [WorkflowEngine.WorkflowEngine],
  }),
);
