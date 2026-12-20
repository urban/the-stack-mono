import { Note, RevisionConflict } from "@repo/core/contract";
import { Effect, Schema } from "effect";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story, TestHost } from "effect/ui/testing";
import { expect, test } from "vitest";
import { notesCases } from "./NotesApp.cases.ts";
import { Create, Message, Refresh, Rename, RequestId } from "./interaction.ts";
import { NotesApp } from "./NotesApp.ts";

const props = {};
const decodeNote = Schema.decodeSync(Note);

const first = RequestId.make(1);
const second = RequestId.make(2);
const third = RequestId.make(3);

test("Story ignores duplicate submits and late rename outcomes, even on the same revision", () =>
  Effect.gen(function* () {
    const story = yield* Story.make(NotesApp, props);
    const note = decodeNote({ id: "one", title: "First", revision: 1 });
    const other = decodeNote({ id: "two", title: "Other", revision: 2 });
    const current = decodeNote({ ...note, title: "Changed elsewhere", revision: 2 });
    const identity = { target: note.id, revision: note.revision };
    story.loaded("notes", [note, other]);
    story
      .send(Message.Selected({ note }))
      .send(Message.ChangedDraft({ title: "My draft" }))
      .send(Message.Selected({ note: other }))
      .send(Message.SubmittedRename())
      .expectExact(Rename.make({ request: first, note: { ...note, title: "My draft" } }));
    story.keepPending(Rename).send(Message.SubmittedRename()).send(Message.RequestedRefresh());
    expect(story.pending).toHaveLength(1);
    story.resolve(
      Rename,
      Message.RenameFailed({ ...identity, request: first, error: "RpcClientError" }),
    );
    story.send(Message.RequestedRefresh()).expectExact(Refresh.make({ request: second }));
    story.resolve(Refresh, Message.Refreshed({ request: second, notes: [note, other] }));
    story
      .send(Message.SubmittedRename())
      .expectExact(Rename.make({ request: third, note: { ...note, title: "My draft" } }));
    const saving = story.model;
    story
      .keepPending(Rename)
      .send(Message.Renamed({ ...identity, request: first, note: current }))
      .send(Message.RenameFailed({ ...identity, request: first, error: "TimeoutError" }))
      .send(Message.Renamed({ ...identity, request: third, note: other }))
      .send(
        Message.RenameFailed({
          ...identity,
          revision: current.revision,
          request: third,
          error: "RpcClientError",
        }),
      );
    expect(story.model).toEqual(saving);
    story.resolve(
      Rename,
      Message.RenameFailed({
        ...identity,
        request: third,
        error: new RevisionConflict({ current }),
      }),
    );
    expect(story.model.workspace.editor).toEqual({
      _tag: "Conflict",
      note: current,
      baseRevision: note.revision,
      draft: "My draft",
    });
  }).pipe(Effect.scoped, Effect.runPromise));

test("Scene derives create eligibility from the Model", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(NotesApp, props);
    scene.loaded("notes", []);
    const create = HtmlLocator.role("button", { name: "Create note" });
    scene.expect(create).toBeDisabled();
    scene.type(HtmlLocator.label("Note title"), "A note");
    scene.expect(create).toBeDisabled(false);
    scene.click(create).expectExact(Create.make({ request: first, title: "A note" }));
    scene.expect(create).toBeDisabled();
    scene.resolve(
      Create,
      Message.Created({
        request: first,
        note: decodeNote({ id: "scene", title: "A note", revision: 1 }),
      }),
    );
    scene.loaded("notes", [decodeNote({ id: "scene", title: "A note", revision: 1 })]);
  }).pipe(Effect.scoped, Effect.runPromise));

test("Play creates a note and renames it without clearing the next create draft", () =>
  Effect.gen(function* () {
    const play = yield* HtmlPlay.fromCase(notesCases.empty);
    yield* play.type(HtmlLocator.label("Note title"), "Play note");
    yield* play.click(HtmlLocator.role("button", { name: "Create note" }));
    yield* play.expect(HtmlLocator.role("status")).toHaveText("Note saved.");
    yield* play.type(HtmlLocator.label("Note title"), "Tomorrow");
    yield* play.type(HtmlLocator.label("Rename title"), "Renamed in Play");
    yield* play.click(HtmlLocator.role("button", { name: "Save title" }));
    yield* play
      .expect(HtmlLocator.role("button", { name: "Renamed in Play" }))
      .toHaveText("Renamed in Play");
    yield* play.expect(HtmlLocator.label("Note title")).toHaveValue("Tomorrow");
  }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise));

test("Play preserves the draft on a fixture conflict and saves it on retry", () =>
  Effect.gen(function* () {
    const play = yield* HtmlPlay.fromCase(notesCases["rename-conflict"]);
    const save = HtmlLocator.role("button", { name: "Save title" });
    yield* play.click(save);
    yield* play.expect(HtmlLocator.label("Rename title")).toHaveValue("My roadmap draft");
    yield* play.expect(Locator.text("Editing revision 2")).toExist();
    yield* play.click(save);
    yield* play.expect(Locator.text("Editing revision 3")).toExist();
    yield* play.expect(HtmlLocator.role("button", { name: "My roadmap draft" })).toExist();
  }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise));

test("an uncertain create blocks replay through failed and stale refreshes", () =>
  Effect.gen(function* () {
    const story = yield* Story.make(NotesApp, props);
    const note = decodeNote({ id: "created", title: "Roadmap", revision: 1 });
    story.loaded("notes", []);
    story
      .send(Message.ChangedCreate({ title: "x".repeat(121) }))
      .send(Message.SubmittedCreate())
      .send(Message.SubmittedRename());
    expect(story.pending).toHaveLength(0);
    story
      .send(Message.ChangedCreate({ title: "Roadmap" }))
      .send(Message.SubmittedCreate())
      .expectExact(Create.make({ request: first, title: "Roadmap" }));
    story.keepPending(Create).send(Message.SubmittedCreate());
    expect(story.pending).toHaveLength(1);
    story.resolve(Create, Message.CreateFailed({ request: first, error: "TimeoutError" }));
    story.send(Message.SubmittedCreate());
    expect(story.pending).toHaveLength(0);
    story.send(Message.RequestedRefresh()).expectExact(Refresh.make({ request: second }));
    story.resolve(Refresh, Message.RefreshFailed({ request: second, error: "RpcClientError" }));
    story.send(Message.Created({ request: first, note })).send(Message.SubmittedCreate());
    expect(story.pending).toHaveLength(0);
    expect(story.model.workspace.createTitle).toBe("Roadmap");
    story.send(Message.RequestedRefresh()).expectExact(Refresh.make({ request: third }));
    story
      .keepPending(Refresh)
      .send(Message.Refreshed({ request: second, notes: [] }))
      .send(Message.SubmittedCreate());
    expect(story.pending).toHaveLength(1);
    expect(story.model.workspace._tag).toBe("Refreshing");
    story.resolve(Refresh, Message.Refreshed({ request: third, notes: [note] }));
    expect(story.pending).toHaveLength(0);
    expect(story.model.workspace._tag).toBe("Ready");
  }).pipe(Effect.scoped, Effect.runPromise));
