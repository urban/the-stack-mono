import { Schema } from "effect";
import type { Effect } from "effect";
import type { WorkflowEngine } from "effect/workflow";
import { expect, expectTypeOf, test } from "vitest";
import type { NoteId, NoteRevision, NoteTitle, StorageFailure } from "./contract.ts";
import { ReviewRequest, reviewKey } from "./review.ts";
import type {
  Decision,
  EpochMillis,
  ReviewerId,
  ReviewId,
  ReviewStatus,
  ReviewStore,
  ReviewUnavailable,
} from "./review.ts";
import { decideReview, requestReview, resumeReview, reviewStatus } from "./review-handlers.ts";

test("approval inputs and operations keep their distinct brands, failures and requirements", () => {
  expectTypeOf<ReviewRequest>().toEqualTypeOf<{
    readonly requestId: ReviewId;
    readonly reviewer: ReviewerId;
    readonly noteId: NoteId;
    readonly revision: NoteRevision;
    readonly title: NoteTitle;
    readonly expiresAt: EpochMillis;
  }>();
  expectTypeOf<string>().not.toExtend<ReviewId | ReviewerId>();
  expectTypeOf<ReviewId>().not.toExtend<ReviewerId | NoteId | NoteTitle>();
  expectTypeOf<ReviewerId>().not.toExtend<NoteId | NoteTitle>();
  expectTypeOf<number>().not.toExtend<EpochMillis>();
  expectTypeOf<EpochMillis>().not.toExtend<NoteRevision>();
  expectTypeOf<NoteRevision>().not.toExtend<EpochMillis>();
  type Services = WorkflowEngine.WorkflowEngine | ReviewStore;
  type Failure = StorageFailure | ReviewUnavailable;
  expectTypeOf(requestReview).toEqualTypeOf<
    (proposal: ReviewRequest) => Effect.Effect<"Requested", StorageFailure, Services>
  >();
  expectTypeOf(reviewStatus).toEqualTypeOf<
    (proposal: ReviewRequest) => Effect.Effect<ReviewStatus, StorageFailure, Services>
  >();
  expectTypeOf(decideReview).toEqualTypeOf<
    (
      proposal: ReviewRequest,
      actor: ReviewerId,
      decision: Decision,
    ) => Effect.Effect<Decision, Failure, Services>
  >();
  expectTypeOf(resumeReview).toEqualTypeOf<
    (proposal: ReviewRequest) => Effect.Effect<void, Failure, Services>
  >();
});

test("the host must bind a validated, normalized proposal", () => {
  const valid = {
    requestId: "r",
    reviewer: "u",
    noteId: "n",
    revision: 1,
    title: "Next",
    expiresAt: 1000,
  };
  const emoji = Schema.decodeSync(ReviewRequest)({
    ...valid,
    noteId: "note-📔",
    title: "Roadmap 🎯",
  });
  expect(Schema.decodeSync(Schema.fromJsonString(ReviewRequest))(reviewKey(emoji))).toEqual(emoji);
  for (const invalid of [
    { requestId: "" },
    { reviewer: "" },
    { noteId: "" },
    { noteId: "\ud800" },
    { title: "bad\udfff" },
    { revision: 0 },
    { title: " untrimmed " },
    { title: "x".repeat(121) },
    { expiresAt: 0 },
    { expiresAt: 1.5 },
    { expiresAt: Number.MAX_SAFE_INTEGER + 1 },
  ]) {
    expect(Schema.is(ReviewRequest)({ ...valid, ...invalid })).toBe(false);
  }
});
