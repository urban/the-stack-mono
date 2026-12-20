import { Context, Schema } from "effect";
import type { Effect } from "effect";
import { Tool, Toolkit } from "effect/ai";
import { DurableDeferred, Workflow, WorkflowEngine } from "effect/workflow";
import { NoteId, NoteRevision, NoteTitle, StorageFailure } from "./contract.ts";

export const ReviewId = Schema.NonEmptyString.pipe(Schema.brand("ReviewId"));
export type ReviewId = typeof ReviewId.Type;
export const ReviewerId = Schema.NonEmptyString.pipe(Schema.brand("ReviewerId"));
export type ReviewerId = typeof ReviewerId.Type;
export const EpochMillis = Schema.Int.check(Schema.isGreaterThan(0)).pipe(
  Schema.brand("EpochMillis"),
);
export type EpochMillis = typeof EpochMillis.Type;

// SQLite converts unpaired UTF-16 surrogates to replacement characters.
// Never approve a target or title that would change during the write.
const exactText = Schema.makeFilter((value: string) => value.isWellFormed());
export const ReviewRequest = Schema.Struct({
  requestId: ReviewId,
  reviewer: ReviewerId,
  noteId: NoteId.check(exactText),
  revision: NoteRevision,
  title: NoteTitle.check(exactText),
  expiresAt: EpochMillis,
});
export type ReviewRequest = typeof ReviewRequest.Type;

// Every reviewed field participates in both the workflow identity and the writer's receipt.
export const reviewKey = Schema.encodeSync(Schema.fromJsonString(ReviewRequest));
export const Decision = Schema.Literals(["Approved", "Declined"]);
export type Decision = typeof Decision.Type;
export const Outcome = Schema.Literals([
  "Renamed",
  "Declined",
  "Expired",
  "Denied",
  "Stale",
  "Missing",
]);
export type Outcome = typeof Outcome.Type;
export const ReviewState = Schema.Union([Outcome, Schema.Literals(["Requested", "Approved"])]);
export type ReviewState = typeof ReviewState.Type;
export const ReviewStatus = Schema.Union([
  ReviewState,
  Schema.Literals(["Waiting", "Unknown", "Failed"]),
]);
export type ReviewStatus = typeof ReviewStatus.Type;
export class ReviewUnavailable extends Schema.TaggedError<
  ReviewUnavailable,
  { readonly brand: unique symbol }
>()("ReviewUnavailable", {}) {}

// The host supplies a current, synchronous local permission check. Never wait for a
// person or a network service inside the writer transaction.
export type CanRename = (proposal: ReviewRequest) => boolean;
export class ReviewStore extends Context.Service<
  ReviewStore,
  {
    readonly request: (proposal: ReviewRequest) => Effect.Effect<void, StorageFailure>;
    readonly read: (
      proposal: ReviewRequest,
    ) => Effect.Effect<ReviewState | "Unknown", StorageFailure>;
    /** Serialize decisions and check the actor, permission and deadline at acceptance. */
    readonly accept: (
      proposal: ReviewRequest,
      actor: ReviewerId,
      decision: Decision,
    ) => Effect.Effect<Decision, ReviewUnavailable | StorageFailure>;
    /** Reconcile first. Commit one terminal receipt together with any rename and event. */
    readonly apply: (
      proposal: ReviewRequest,
    ) => Effect.Effect<Outcome, ReviewUnavailable | StorageFailure>;
  }
>()("@repo/core/ReviewStore") {}

type Services = WorkflowEngine.WorkflowEngine | ReviewStore;
export interface ReviewOperations {
  readonly request: (
    proposal: ReviewRequest,
  ) => Effect.Effect<"Requested", StorageFailure, Services>;
  readonly status: (
    proposal: ReviewRequest,
  ) => Effect.Effect<ReviewStatus, StorageFailure, Services>;
  /** Acceptance commits the human decision. It does not report an executed action. */
  readonly decide: (
    proposal: ReviewRequest,
    actor: ReviewerId,
    decision: Decision,
  ) => Effect.Effect<Decision, ReviewUnavailable | StorageFailure, Services>;
  /** Trusted delivery and recovery. Poll status for the committed outcome. */
  readonly resume: (
    proposal: ReviewRequest,
  ) => Effect.Effect<void, ReviewUnavailable | StorageFailure, Services>;
}

export const humanDecision = DurableDeferred.make("HumanDecision", { success: Decision });

// A new protocol identity prevents replaying old, observation-only approvals as writes.
export const reviewRename = Workflow.make("ApplyReviewedRename", {
  payload: ReviewRequest,
  idempotencyKey: reviewKey,
  success: Outcome,
  error: Schema.Union([StorageFailure, ReviewUnavailable]),
}).annotate(Workflow.SuspendOnFailure, true);

export const reviewTools = Toolkit.make(
  Tool.make("RequestReview", {
    description: "Submit the bound rename proposal for human review.",
    success: Schema.Literal("Requested"),
    failure: StorageFailure,
    dependencies: [WorkflowEngine.WorkflowEngine, ReviewStore],
  }),
  Tool.make("ReviewStatus", {
    description: "Read the bound proposal's status. Only Renamed means the change committed.",
    success: ReviewStatus,
    failure: StorageFailure,
    dependencies: [WorkflowEngine.WorkflowEngine, ReviewStore],
  }),
);
