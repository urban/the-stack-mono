import { Effect, ManagedRuntime, Schedule, Schema, Stream } from "effect";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { ReviewRequest, ReviewerId, reviewTools } from "@repo/core/review";
import { decideReview, reviewHandlers, reviewStatus } from "@repo/core/review-handlers";
import { reviewRuntime } from "../packages/host/src/review.ts";

const proposal = (expiresAt: number) =>
  Schema.decodeSync(ReviewRequest)({
    requestId: "request-1",
    noteId: "note-1",
    title: "Roadmap",
    revision: 1,
    reviewer: "editor-1",
    expiresAt,
  });

const call = (request: ReviewRequest, name: keyof typeof reviewTools.tools) =>
  Effect.gen(function* () {
    const tools = yield* reviewTools;
    const stream = yield* tools.handle(name, {});
    const values = yield* Stream.runCollect(stream);
    return values.map((entry) => entry.result);
  }).pipe(Effect.provide(reviewHandlers(request)));

const waitFor = (request: ReviewRequest, status: Effect.Success<ReturnType<typeof reviewStatus>>) =>
  reviewStatus(request).pipe(
    Effect.repeat({
      until: (value) => value === status,
      times: 100,
      schedule: Schedule.spaced("20 millis"),
    }),
  );

test("only the assigned human can resolve an exact proposal across Cluster restarts", async () => {
  const directory = mkdtempSync(join(tmpdir(), "stack-review-"));
  const filename = join(directory, "reviews.sqlite");
  const request = proposal(Date.now() + 60_000);
  let runtime = ManagedRuntime.make(reviewRuntime(filename));
  try {
    expect(Object.keys(reviewTools.tools).sort()).toEqual(["RequestReview", "ReviewStatus"]);
    expect(await runtime.runPromise(call(request, "RequestReview"))).toEqual(["Requested"]);
    expect(await runtime.runPromise(waitFor(request, "Waiting"))).toBe("Waiting");
    await runtime.dispose();
    runtime = ManagedRuntime.make(reviewRuntime(filename));
    expect(await runtime.runPromise(call(request, "ReviewStatus"))).toEqual(["Waiting"]);
    const rejected = (changed: ReviewRequest, actor = request.reviewer) =>
      runtime.runPromise(Effect.flip(decideReview(changed, actor, "Approved")));
    expect((await rejected(request, ReviewerId.make("other")))._tag).toBe("ReviewUnavailable");
    const revised = Schema.decodeSync(ReviewRequest)({ ...request, revision: 2 });
    expect((await rejected(revised))._tag).toBe("ReviewUnavailable");
    await runtime.runPromise(decideReview(request, request.reviewer, "Approved"));
    expect(await runtime.runPromise(waitFor(request, "Approved"))).toBe("Approved");
    expect((await rejected(request))._tag).toBe("ReviewUnavailable");
    await runtime.runPromise(call(request, "RequestReview"));
    expect(await runtime.runPromise(call(request, "ReviewStatus"))).toEqual(["Approved"]);
    for (const changed of [
      { revision: 2 },
      { noteId: "another-note" },
      { requestId: "another-request" },
      { reviewer: "another-editor" },
      { title: "Changed" },
      { expiresAt: request.expiresAt + 1 },
    ]) {
      const other = Schema.decodeSync(ReviewRequest)({ ...request, ...changed });
      expect(await runtime.runPromise(call(other, "ReviewStatus"))).toEqual(["Unknown"]);
    }
    await runtime.runPromise(call(revised, "RequestReview"));
    expect(await runtime.runPromise(waitFor(revised, "Waiting"))).toBe("Waiting");
    await runtime.runPromise(decideReview(revised, revised.reviewer, "Declined"));
    expect(await runtime.runPromise(waitFor(revised, "Declined"))).toBe("Declined");
    const expired = proposal(Date.now() + 500);
    await runtime.runPromise(call(expired, "RequestReview"));
    expect(await runtime.runPromise(waitFor(expired, "Waiting"))).toBe("Waiting");
    expect(await runtime.runPromise(waitFor(expired, "Expired"))).toBe("Expired");
    expect((await rejected(expired))._tag).toBe("ReviewUnavailable");
  } finally {
    await runtime.dispose();
    rmSync(directory, { recursive: true, force: true });
  }
});
