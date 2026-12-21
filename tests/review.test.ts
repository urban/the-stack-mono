import { Effect, Exit, Layer, ManagedRuntime, Option, Schedule, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, onTestFinished, test } from "vitest";
import { createNote, listNotes, renameNote } from "@repo/core";
import { Caller } from "@repo/core/contract";
import {
  ReviewRequest,
  ReviewerId,
  ReviewStore,
  reviewRename,
  reviewTools,
} from "@repo/core/review";
import type { CanRename, ReviewStatus } from "@repo/core/review";
import {
  decideReview,
  requestReview,
  resumeReview,
  reviewHandlers,
  reviewStatus,
} from "@repo/core/review-handlers";
import { sqliteLayer } from "../packages/db-sqlite/src/notes.ts";
import { reviewDatabase } from "../packages/db-sqlite/src/review-storage.ts";
import { reviewRunner, reviewRuntime } from "../packages/host/src/review.ts";

const proposal = (expiresAt = Date.now() + 60_000) =>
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

const until =
  (expected: string) =>
  <A extends string, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.repeat({
        until: (value) => value === expected,
        times: 150,
        schedule: Schedule.spaced("20 millis"),
      }),
    );

const checkpoint = (request: ReviewRequest) =>
  Effect.gen(function* () {
    const id = yield* reviewRename.executionId(request);
    const result = yield* reviewRename.poll(id);
    if (Option.isNone(result)) {
      return "Pending" as const;
    }
    if (result.value._tag === "Suspended") {
      return "Suspended" as const;
    }
    return Exit.isSuccess(result.value.exit) ? result.value.exit.value : ("Failed" as const);
  });

const harness = async (canRename: CanRename = () => true) => {
  const directory = mkdtempSync(join(tmpdir(), "stack-review-"));
  const filename = join(directory, "notes.sqlite");
  const notes = ManagedRuntime.make(
    sqliteLayer(filename).pipe(Layer.provideMerge(Layer.succeed(Caller, { source: "test" }))),
  );
  const live = () => reviewRuntime(directory, canRename);
  let runner = ManagedRuntime.make(live());
  const db = new DatabaseSync(filename);
  onTestFinished(async () => {
    db.close();
    await runner.dispose();
    await notes.dispose();
    rmSync(directory, { recursive: true, force: true });
  });
  const note = await notes.runPromise(createNote(proposal().noteId, "Original"));
  const events = () => db.prepare("SELECT title, revision FROM note_events ORDER BY rowid").all();
  const restart = async (layer = live()) => {
    await runner.dispose();
    runner = ManagedRuntime.make(layer);
  };
  const waitFor = (request: ReviewRequest, status: ReviewStatus) =>
    runner.runPromise(reviewStatus(request).pipe(until(status)));
  const request = async (target: ReviewRequest) => {
    expect(await runner.runPromise(call(target, "RequestReview"))).toEqual(["Requested"]);
    expect(await waitFor(target, "Waiting")).toBe("Waiting");
  };
  return {
    directory,
    filename,
    notes,
    note,
    db,
    events,
    restart,
    waitFor,
    request,
    get runner() {
      return runner;
    },
  };
};

const approve = (target: ReviewRequest) => decideReview(target, target.reviewer, "Approved");

test("only the assigned human can approve an exact proposal across Cluster restarts", async () => {
  const h = await harness();
  const request = proposal();
  expect(Object.keys(reviewTools.tools).sort()).toEqual(["RequestReview", "ReviewStatus"]);
  await h.request(request);
  await h.restart();
  expect(await h.runner.runPromise(call(request, "ReviewStatus"))).toEqual(["Waiting"]);
  const rejected = (changed: ReviewRequest, actor = request.reviewer) =>
    h.runner.runPromise(Effect.flip(decideReview(changed, actor, "Approved")));
  expect((await rejected(request, ReviewerId.make("other")))._tag).toBe("ReviewUnavailable");
  const alternatives = [
    { revision: 2 },
    { noteId: "another-note" },
    { requestId: "another-request" },
    { reviewer: "another-editor" },
    { title: "Changed" },
    { expiresAt: request.expiresAt + 1 },
  ].map((changed) => Schema.decodeSync(ReviewRequest)({ ...request, ...changed }));
  for (const other of alternatives) {
    expect(await h.runner.runPromise(call(other, "ReviewStatus"))).toEqual(["Unknown"]);
    expect((await rejected(other, other.reviewer))._tag).toBe("ReviewUnavailable");
  }
  const lost = await h.runner.runPromiseExit(
    approve(request).pipe(Effect.andThen(Effect.interrupt)),
  );
  expect(Exit.hasInterrupts(lost)).toBe(true);
  await h.restart();
  expect(await h.runner.runPromise(call(request, "ReviewStatus"))).toEqual(["Approved"]);
  expect((await rejected(request))._tag).toBe("ReviewUnavailable");
  const store = await h.runner.runPromise(Effect.service(ReviewStore));
  for (const other of alternatives) {
    expect((await h.runner.runPromise(Effect.flip(store.apply(other))))._tag).toBe(
      "ReviewUnavailable",
    );
  }
  expect(await h.notes.runPromise(listNotes)).toEqual([h.note]);
  await h.runner.runPromise(resumeReview(request));
  expect(await h.waitFor(request, "Renamed")).toBe("Renamed");
  await h.runner.runPromise(call(request, "RequestReview"));
  await h.runner.runPromise(resumeReview(request));
  expect(await h.runner.runPromise(call(request, "ReviewStatus"))).toEqual(["Renamed"]);
  expect(h.events()).toHaveLength(2);
});

test("only the optional runner installs the separate review ledger", async () => {
  const h = await harness();
  expect(h.db.prepare("SELECT name FROM sqlite_schema WHERE name LIKE '%review%'").all()).toEqual(
    [],
  );
  await h.runner.runPromise(Effect.void);
  expect(
    h.db.prepare("SELECT name FROM effect_sql_migrations ORDER BY migration_id").all(),
  ).toEqual([{ name: "notes" }, { name: "event_history" }]);
  expect(h.db.prepare("SELECT name FROM review_migrations").all()).toEqual([
    { name: "rename_reviews" },
  ]);
});

test("a decline survives replay and a competing approval cannot replace it", async () => {
  const h = await harness();
  const original = proposal();
  const request = Schema.decodeSync(ReviewRequest)({ ...original, revision: 2 });
  await h.request(original);
  await h.request(request);
  expect(await h.runner.runPromise(decideReview(request, request.reviewer, "Declined"))).toBe(
    "Declined",
  );
  await h.runner.runPromise(resumeReview(request));
  expect(await h.runner.runPromise(checkpoint(request).pipe(until("Declined")))).toBe("Declined");
  await h.restart();
  expect((await h.runner.runPromise(Effect.flip(approve(request))))._tag).toBe("ReviewUnavailable");
  expect(await h.runner.runPromise(call(request, "ReviewStatus"))).toEqual(["Declined"]);
  expect(await h.runner.runPromise(call(original, "ReviewStatus"))).toEqual(["Waiting"]);
  expect(await h.notes.runPromise(listNotes)).toEqual([h.note]);
});

test("concurrent opposite decisions have one durable winner", async () => {
  const h = await harness();
  const request = proposal();
  await h.request(request);
  const results = await Promise.all(
    (["Approved", "Declined"] as const).map((decision) =>
      h.runner.runPromise(
        decideReview(request, request.reviewer, decision).pipe(
          Effect.catchTag("ReviewUnavailable", () => Effect.succeed("Rejected" as const)),
        ),
      ),
    ),
  );
  expect(results.filter((value) => value === "Rejected")).toHaveLength(1);
  const accepted = results.find((value) => value !== "Rejected");
  await h.restart();
  expect(await h.runner.runPromise(reviewStatus(request))).toBe(accepted);
  await h.runner.runPromise(resumeReview(request));
  const outcome = accepted === "Approved" ? "Renamed" : "Declined";
  expect(await h.runner.runPromise(checkpoint(request).pipe(until(outcome)))).toBe(outcome);
  expect(h.events()).toHaveLength(accepted === "Approved" ? 2 : 1);
});

test("permission is checked at acceptance and again before consuming the approval", async () => {
  let allowed = false;
  const h = await harness(() => allowed);
  const request = proposal();
  await h.request(request);
  expect((await h.runner.runPromise(Effect.flip(approve(request))))._tag).toBe("ReviewUnavailable");
  allowed = true;
  await h.runner.runPromise(approve(request));
  allowed = false;
  await h.runner.runPromise(resumeReview(request));
  expect(await h.waitFor(request, "Denied")).toBe("Denied");
  allowed = true;
  await h.runner.runPromise(resumeReview(request));
  expect(await h.notes.runPromise(listNotes)).toEqual([h.note]);
  expect(h.events()).toHaveLength(1);
});

test("a concurrent edit makes the accepted proposal stale", async () => {
  const h = await harness();
  const request = proposal();
  await h.request(request);
  await h.runner.runPromise(approve(request));
  const current = await h.notes.runPromise(renameNote(h.note.id, h.note.revision, "Newer"));
  await h.runner.runPromise(resumeReview(request));
  expect(await h.waitFor(request, "Stale")).toBe("Stale");
  expect(await h.notes.runPromise(listNotes)).toEqual([current]);
  expect(h.events()).toHaveLength(2);
});

test("a late decision and a delayed approved action both expire without a write", async () => {
  const h = await harness();
  const request = proposal();
  await h.request(request);
  // Preflight sees a waiting request. Simulate crossing the deadline before
  // the writer acquires its lock, without changing the Cluster runner's clock.
  const late = approve(request).pipe(
    Effect.updateService(ReviewStore, (store) => ({
      ...store,
      accept: (target, actor, decision) =>
        TestClock.setTime(target.expiresAt).pipe(
          Effect.andThen(store.accept(target, actor, decision)),
          Effect.provide(TestClock.layer()),
        ),
    })),
  );
  expect((await h.runner.runPromise(Effect.flip(late)))._tag).toBe("ReviewUnavailable");
  await h.runner.runPromise(approve(request));
  const store = await h.runner.runPromise(Effect.service(ReviewStore));
  const delayed = TestClock.setTime(request.expiresAt).pipe(
    Effect.andThen(store.apply(request)),
    Effect.provide(TestClock.layer()),
  );
  expect(await h.runner.runPromise(delayed)).toBe("Expired");
  expect(await h.notes.runPromise(listNotes)).toEqual([h.note]);
});

test("an unanswered request expires on the durable clock", async () => {
  const h = await harness();
  const request = proposal(Date.now() + 1000);
  await h.request(request);
  expect(await h.waitFor(request, "Expired")).toBe("Expired");
  expect((await h.runner.runPromise(Effect.flip(approve(request))))._tag).toBe("ReviewUnavailable");
  expect(await h.notes.runPromise(listNotes)).toEqual([h.note]);
});

test("a rejected decision stays pending, and receipt failure rolls back note and event", async () => {
  const h = await harness();
  const request = proposal();
  await h.request(request);
  h.db.exec(
    "CREATE TRIGGER fail_decision BEFORE UPDATE OF decision ON rename_reviews BEGIN SELECT RAISE(ABORT, 'fixture'); END",
  );
  expect((await h.runner.runPromise(Effect.flip(approve(request))))._tag).toBe("StorageFailure");
  expect(await h.runner.runPromise(reviewStatus(request))).toBe("Waiting");
  h.db.exec("DROP TRIGGER fail_decision");
  await h.runner.runPromise(approve(request));
  h.db.exec(
    "CREATE TRIGGER fail_receipt BEFORE UPDATE OF outcome ON rename_reviews BEGIN SELECT RAISE(ABORT, 'fixture'); END",
  );
  await h.runner.runPromise(resumeReview(request));
  expect(await h.waitFor(request, "Failed")).toBe("Failed");
  expect(await h.notes.runPromise(listNotes)).toEqual([h.note]);
  expect(h.events()).toHaveLength(1);
  await h.restart();
  h.db.exec("DROP TRIGGER fail_receipt");
  await h.runner.runPromise(resumeReview(request));
  expect(await h.waitFor(request, "Renamed")).toBe("Renamed");
  expect(h.events()).toHaveLength(2);
});

test("a fresh runner reconciles a committed rename interrupted before its checkpoint", async () => {
  const h = await harness();
  const request = proposal();
  await h.request(request);
  await h.runner.runPromise(approve(request));
  await h.restart(
    reviewRunner(h.directory).pipe(
      Layer.updateService(ReviewStore, (store) => ({
        ...store,
        apply: (target) => store.apply(target).pipe(Effect.andThen(Effect.interrupt)),
      })),
      Layer.provideMerge(reviewDatabase(h.filename, () => true)),
    ),
  );
  await h.runner.runPromise(resumeReview(request));
  expect(await h.waitFor(request, "Renamed")).toBe("Renamed");
  expect(await h.runner.runPromise(checkpoint(request).pipe(until("Suspended")))).toBe("Suspended");
  await h.restart();
  await h.runner.runPromise(resumeReview(request));
  expect(await h.runner.runPromise(checkpoint(request).pipe(until("Renamed")))).toBe("Renamed");
  expect(await h.notes.runPromise(listNotes)).toEqual([
    { id: "note-1", title: "Roadmap", revision: 2 },
  ]);
  expect(h.events()).toEqual([
    { title: "Original", revision: 1 },
    { title: "Roadmap", revision: 2 },
  ]);
});

test("Cluster completion cannot stand in for a missing Notes receipt", async () => {
  const h = await harness();
  const request = proposal();
  await h.request(request);
  await h.runner.runPromise(approve(request));
  await h.runner.runPromise(resumeReview(request));
  expect(await h.runner.runPromise(checkpoint(request).pipe(until("Renamed")))).toBe("Renamed");
  h.db.exec("UPDATE rename_reviews SET outcome = NULL");
  expect(await h.runner.runPromise(call(request, "ReviewStatus"))).toEqual(["Failed"]);
});

test("Cluster storage failures are safe to report and the same proposal can recover", async () => {
  const h = await harness();
  const request = proposal();
  await h.runner.runPromise(Effect.void);
  using cluster = new DatabaseSync(join(h.directory, "cluster.sqlite"));
  cluster.exec(
    "CREATE TRIGGER fail_submission BEFORE INSERT ON cluster_messages BEGIN SELECT RAISE(ABORT, 'private fixture'); END",
  );
  const unavailable = { _tag: "StorageFailure", message: "Review storage is unavailable." };
  const submission = await h.runner.runPromise(Effect.flip(requestReview(request)));
  expect(submission).toMatchObject(unavailable);
  cluster.exec("DROP TRIGGER fail_submission");
  await h.request(request);
  cluster.exec("ALTER TABLE cluster_replies RENAME TO unavailable_replies");
  try {
    const poll = await h.runner.runPromise(Effect.flip(reviewStatus(request)));
    expect(poll).toMatchObject(unavailable);
  } finally {
    cluster.exec("ALTER TABLE unavailable_replies RENAME TO cluster_replies");
  }
  await h.runner.runPromise(approve(request));
  await h.runner.runPromise(resumeReview(request));
  expect(await h.waitFor(request, "Renamed")).toBe("Renamed");
  expect(h.events()).toHaveLength(2);
});
