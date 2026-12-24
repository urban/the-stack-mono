import {
  Clock,
  Effect,
  Exit,
  Fiber,
  Layer,
  ManagedRuntime,
  Option,
  Schedule,
  Schema,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "@effect/vitest";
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
    const handlers = yield* Layer.build(reviewHandlers(request));
    const tools = yield* Effect.provideContext(reviewTools, handlers);
    const stream = yield* tools.handle(name, {});
    const values = yield* Stream.runCollect(stream);
    return values.map((entry) => entry.result);
  }).pipe(Effect.scoped);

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

const harness = (canRename: CanRename = () => true) =>
  Effect.gen(function* () {
    const directory = yield* Effect.acquireRelease(
      Effect.sync(() => mkdtempSync(join(tmpdir(), "stack-review-"))),
      (folder) => Effect.sync(() => rmSync(folder, { recursive: true, force: true })),
    );
    const filename = join(directory, "notes.sqlite");
    const notes = Effect.provideContext(
      yield* Layer.build(
        sqliteLayer(filename).pipe(Layer.provideMerge(Layer.succeed(Caller, { source: "test" }))),
      ),
    );
    const note = yield* notes(createNote(proposal().noteId, "Original"));
    const db = yield* Effect.acquireDisposable(Effect.sync(() => new DatabaseSync(filename)));
    const events = () => db.prepare("SELECT title, revision FROM note_events ORDER BY rowid").all();

    // Start Cluster only on first use. A restart closes its scope but keeps Notes open.
    const live = () => reviewRuntime(directory, canRename);
    let runner = ManagedRuntime.make(live());
    yield* Effect.addFinalizer(() => runner.disposeEffect);
    const run = <A, E>(program: Effect.Effect<A, E, Layer.Success<ReturnType<typeof live>>>) =>
      Effect.flatMap(runner.contextEffect, (context) => Effect.provideContext(program, context));
    const restart = (layer = live()) =>
      Effect.gen(function* () {
        yield* runner.disposeEffect;
        runner = ManagedRuntime.make(layer);
      });
    const waitFor = (request: ReviewRequest, status: ReviewStatus) =>
      run(reviewStatus(request).pipe(until(status)));
    const request = (target: ReviewRequest) =>
      Effect.gen(function* () {
        expect(yield* run(call(target, "RequestReview"))).toEqual(["Requested"]);
        expect(yield* waitFor(target, "Waiting")).toBe("Waiting");
      });
    return { directory, filename, notes, note, db, events, restart, waitFor, request, run };
  });

const approve = (target: ReviewRequest) => decideReview(target, target.reviewer, "Approved");

it.live("only the assigned human can approve an exact proposal across Cluster restarts", () =>
  Effect.gen(function* () {
    const h = yield* harness();
    const request = proposal();
    expect(Object.keys(reviewTools.tools).sort()).toEqual(["RequestReview", "ReviewStatus"]);
    yield* h.request(request);
    yield* h.restart();
    expect(yield* h.run(call(request, "ReviewStatus"))).toEqual(["Waiting"]);
    const rejected = (changed: ReviewRequest, actor = request.reviewer) =>
      h.run(Effect.flip(decideReview(changed, actor, "Approved")));
    expect((yield* rejected(request, ReviewerId.make("other")))._tag).toBe("ReviewUnavailable");
    const alternatives = [
      { revision: 2 },
      { noteId: "another-note" },
      { requestId: "another-request" },
      { reviewer: "another-editor" },
      { title: "Changed" },
      { expiresAt: request.expiresAt + 1 },
    ].map((changed) => Schema.decodeSync(ReviewRequest)({ ...request, ...changed }));
    for (const other of alternatives) {
      expect(yield* h.run(call(other, "ReviewStatus"))).toEqual(["Unknown"]);
      expect((yield* rejected(other, other.reviewer))._tag).toBe("ReviewUnavailable");
    }
    const lost = yield* h
      .run(approve(request).pipe(Effect.andThen(Effect.interrupt)))
      .pipe(Effect.forkChild, Effect.flatMap(Fiber.await));
    expect(Exit.hasInterrupts(lost)).toBe(true);
    yield* h.restart();
    expect(yield* h.run(call(request, "ReviewStatus"))).toEqual(["Approved"]);
    expect((yield* rejected(request))._tag).toBe("ReviewUnavailable");
    const store = yield* h.run(Effect.service(ReviewStore));
    for (const other of alternatives) {
      expect((yield* h.run(Effect.flip(store.apply(other))))._tag).toBe("ReviewUnavailable");
    }
    expect(yield* h.notes(listNotes)).toEqual([h.note]);
    yield* h.run(resumeReview(request));
    expect(yield* h.waitFor(request, "Renamed")).toBe("Renamed");
    yield* h.run(call(request, "RequestReview"));
    yield* h.run(resumeReview(request));
    expect(yield* h.run(call(request, "ReviewStatus"))).toEqual(["Renamed"]);
    expect(h.events()).toHaveLength(2);
  }),
);

it.live("only the optional runner installs the separate review ledger", () =>
  Effect.gen(function* () {
    const h = yield* harness();
    expect(h.db.prepare("SELECT name FROM sqlite_schema WHERE name LIKE '%review%'").all()).toEqual(
      [],
    );
    yield* h.run(Effect.void);
    expect(
      h.db.prepare("SELECT name FROM effect_sql_migrations ORDER BY migration_id").all(),
    ).toEqual([{ name: "notes" }, { name: "event_history" }]);
    expect(h.db.prepare("SELECT name FROM review_migrations").all()).toEqual([
      { name: "rename_reviews" },
    ]);
  }),
);

it.live("a decline survives replay and a competing approval cannot replace it", () =>
  Effect.gen(function* () {
    const h = yield* harness();
    const original = proposal();
    const request = yield* Schema.decodeEffect(ReviewRequest)({ ...original, revision: 2 });
    yield* h.request(original);
    yield* h.request(request);
    expect(yield* h.run(decideReview(request, request.reviewer, "Declined"))).toBe("Declined");
    yield* h.run(resumeReview(request));
    expect(yield* h.run(checkpoint(request).pipe(until("Declined")))).toBe("Declined");
    yield* h.restart();
    expect((yield* h.run(Effect.flip(approve(request))))._tag).toBe("ReviewUnavailable");
    expect(yield* h.run(call(request, "ReviewStatus"))).toEqual(["Declined"]);
    expect(yield* h.run(call(original, "ReviewStatus"))).toEqual(["Waiting"]);
    expect(yield* h.notes(listNotes)).toEqual([h.note]);
  }),
);

it.live("concurrent opposite decisions have one durable winner", () =>
  Effect.gen(function* () {
    const h = yield* harness();
    const request = proposal();
    yield* h.request(request);
    const results = yield* Effect.all(
      (["Approved", "Declined"] as const).map((decision) =>
        h.run(
          decideReview(request, request.reviewer, decision).pipe(
            Effect.catchTag("ReviewUnavailable", () => Effect.succeed("Rejected" as const)),
          ),
        ),
      ),
      { concurrency: "unbounded" },
    );
    expect(results.filter((value) => value === "Rejected")).toHaveLength(1);
    const accepted = results.find((value) => value !== "Rejected");
    yield* h.restart();
    expect(yield* h.run(reviewStatus(request))).toBe(accepted);
    yield* h.run(resumeReview(request));
    const outcome = accepted === "Approved" ? "Renamed" : "Declined";
    expect(yield* h.run(checkpoint(request).pipe(until(outcome)))).toBe(outcome);
    expect(h.events()).toHaveLength(accepted === "Approved" ? 2 : 1);
  }),
);

it.live("permission is checked at acceptance and again before consuming the approval", () =>
  Effect.gen(function* () {
    let allowed = false;
    const h = yield* harness(() => allowed);
    const request = proposal();
    yield* h.request(request);
    expect((yield* h.run(Effect.flip(approve(request))))._tag).toBe("ReviewUnavailable");
    allowed = true;
    yield* h.run(approve(request));
    allowed = false;
    yield* h.run(resumeReview(request));
    expect(yield* h.waitFor(request, "Denied")).toBe("Denied");
    allowed = true;
    yield* h.run(resumeReview(request));
    expect(yield* h.notes(listNotes)).toEqual([h.note]);
    expect(h.events()).toHaveLength(1);
  }),
);

it.live("a concurrent edit makes the accepted proposal stale", () =>
  Effect.gen(function* () {
    const h = yield* harness();
    const request = proposal();
    yield* h.request(request);
    yield* h.run(approve(request));
    const current = yield* h.notes(renameNote(h.note.id, h.note.revision, "Newer"));
    yield* h.run(resumeReview(request));
    expect(yield* h.waitFor(request, "Stale")).toBe("Stale");
    expect(yield* h.notes(listNotes)).toEqual([current]);
    expect(h.events()).toHaveLength(2);
  }),
);

it.live("a late decision and a delayed approved action both expire without a write", () =>
  Effect.gen(function* () {
    const h = yield* harness();
    const request = proposal();
    yield* h.request(request);
    yield* h.run(
      Effect.gen(function* () {
        // Only the writer crosses the deadline. Preflight and Cluster keep the live clock.
        const clock = yield* TestClock.make();
        yield* clock.setTime(request.expiresAt);
        const atExpiry = Effect.provideService(Clock.Clock, clock);
        const late = approve(request).pipe(
          Effect.updateService(ReviewStore, (store) => ({
            ...store,
            accept: (target, actor, decision) => atExpiry(store.accept(target, actor, decision)),
          })),
        );
        expect((yield* Effect.flip(late))._tag).toBe("ReviewUnavailable");
        yield* approve(request);
        const store = yield* ReviewStore;
        expect(yield* atExpiry(store.apply(request))).toBe("Expired");
      }).pipe(Effect.scoped),
    );
    expect(yield* h.notes(listNotes)).toEqual([h.note]);
  }),
);

it.live("an unanswered request expires on the durable clock", () =>
  Effect.gen(function* () {
    const h = yield* harness();
    const request = proposal(Date.now() + 1000);
    yield* h.request(request);
    expect(yield* h.waitFor(request, "Expired")).toBe("Expired");
    expect((yield* h.run(Effect.flip(approve(request))))._tag).toBe("ReviewUnavailable");
    expect(yield* h.notes(listNotes)).toEqual([h.note]);
  }),
);

it.live("a rejected decision stays pending, and receipt failure rolls back note and event", () =>
  Effect.gen(function* () {
    const h = yield* harness();
    const request = proposal();
    yield* h.request(request);
    h.db.exec(
      "CREATE TRIGGER fail_decision BEFORE UPDATE OF decision ON rename_reviews BEGIN SELECT RAISE(ABORT, 'fixture'); END",
    );
    expect((yield* h.run(Effect.flip(approve(request))))._tag).toBe("StorageFailure");
    expect(yield* h.run(reviewStatus(request))).toBe("Waiting");
    h.db.exec("DROP TRIGGER fail_decision");
    yield* h.run(approve(request));
    h.db.exec(
      "CREATE TRIGGER fail_receipt BEFORE UPDATE OF outcome ON rename_reviews BEGIN SELECT RAISE(ABORT, 'fixture'); END",
    );
    yield* h.run(resumeReview(request));
    expect(yield* h.waitFor(request, "Failed")).toBe("Failed");
    expect(yield* h.notes(listNotes)).toEqual([h.note]);
    expect(h.events()).toHaveLength(1);
    yield* h.restart();
    h.db.exec("DROP TRIGGER fail_receipt");
    yield* h.run(resumeReview(request));
    expect(yield* h.waitFor(request, "Renamed")).toBe("Renamed");
    expect(h.events()).toHaveLength(2);
  }),
);

it.live("a fresh runner reconciles a committed rename interrupted before its checkpoint", () =>
  Effect.gen(function* () {
    const h = yield* harness();
    const request = proposal();
    yield* h.request(request);
    yield* h.run(approve(request));
    yield* h.restart(
      reviewRunner(h.directory).pipe(
        Layer.updateService(ReviewStore, (store) => ({
          ...store,
          apply: (target) => store.apply(target).pipe(Effect.andThen(Effect.interrupt)),
        })),
        Layer.provideMerge(reviewDatabase(h.filename, () => true)),
      ),
    );
    yield* h.run(resumeReview(request));
    expect(yield* h.waitFor(request, "Renamed")).toBe("Renamed");
    expect(yield* h.run(checkpoint(request).pipe(until("Suspended")))).toBe("Suspended");
    yield* h.restart();
    yield* h.run(resumeReview(request));
    expect(yield* h.run(checkpoint(request).pipe(until("Renamed")))).toBe("Renamed");
    expect(yield* h.notes(listNotes)).toEqual([{ id: "note-1", title: "Roadmap", revision: 2 }]);
    expect(h.events()).toEqual([
      { title: "Original", revision: 1 },
      { title: "Roadmap", revision: 2 },
    ]);
  }),
);

it.live("Cluster completion cannot stand in for a missing Notes receipt", () =>
  Effect.gen(function* () {
    const h = yield* harness();
    const request = proposal();
    yield* h.request(request);
    yield* h.run(approve(request));
    yield* h.run(resumeReview(request));
    expect(yield* h.run(checkpoint(request).pipe(until("Renamed")))).toBe("Renamed");
    h.db.exec("UPDATE rename_reviews SET outcome = NULL");
    expect(yield* h.run(call(request, "ReviewStatus"))).toEqual(["Failed"]);
  }),
);

it.live("Cluster storage failures are safe to report and the same proposal can recover", () =>
  Effect.gen(function* () {
    const h = yield* harness();
    const request = proposal();
    yield* h.run(Effect.void);
    const cluster = yield* Effect.acquireDisposable(
      Effect.sync(() => new DatabaseSync(join(h.directory, "cluster.sqlite"))),
    );
    cluster.exec(
      "CREATE TRIGGER fail_submission BEFORE INSERT ON cluster_messages BEGIN SELECT RAISE(ABORT, 'private fixture'); END",
    );
    const unavailable = { _tag: "StorageFailure", message: "Review storage is unavailable." };
    const submission = yield* h.run(Effect.flip(requestReview(request)));
    expect(submission).toMatchObject(unavailable);
    cluster.exec("DROP TRIGGER fail_submission");
    yield* h.request(request);
    const poll = yield* Effect.acquireUseRelease(
      Effect.sync(() => cluster.exec("ALTER TABLE cluster_replies RENAME TO unavailable_replies")),
      () => h.run(Effect.flip(reviewStatus(request))),
      () =>
        Effect.sync(() =>
          cluster.exec("ALTER TABLE unavailable_replies RENAME TO cluster_replies"),
        ),
    );
    expect(poll).toMatchObject(unavailable);
    yield* h.run(approve(request));
    yield* h.run(resumeReview(request));
    expect(yield* h.waitFor(request, "Renamed")).toBe("Renamed");
    expect(h.events()).toHaveLength(2);
  }),
);
