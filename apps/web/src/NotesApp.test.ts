import { Note, RevisionConflict } from "@repo/core/contract";
import { Effect, Layer, Schema } from "effect";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Case, Locator, Story, TestHost } from "effect/ui/testing";
import { expect, test } from "vitest";
import { AppLayers } from "./handlers.ts";
import { notesFixtureLayer } from "./notesFixture.ts";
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
      .send(
        Message.Renamed({
          ...identity,
          request: first,
          note: decodeNote({ ...note, title: "My draft", revision: 2 }),
        }),
      )
      .send(Message.RenameFailed({ ...identity, request: first, error: "TimeoutError" }))
      .send(Message.Renamed({ ...identity, request: third, target: other.id, note: other }))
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
    yield* play.type(HtmlLocator.label("Note title"), " Play note ");
    yield* play.click(HtmlLocator.role("button", { name: "Create note" }));
    yield* play.expect(HtmlLocator.role("status")).toHaveText("Note saved.");
    yield* play.type(HtmlLocator.label("Note title"), "Tomorrow");
    yield* play.type(HtmlLocator.label("Rename title"), " Renamed in Play ");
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

test("Play keeps both drafts and allows retry when the server has an earlier revision", () =>
  Effect.gen(function* () {
    const selected = decodeNote({ id: "restored", title: "Before restore", revision: 2 });
    const restored = decodeNote({ ...selected, title: "Original", revision: 1 });
    const cases = Case.make(NotesApp, {
      restored: {
        props: {},
        messages: [Message.Selected({ note: selected })],
        layer: AppLayers.pipe(Layer.provide(notesFixtureLayer([restored]))),
      },
    });
    const play = yield* HtmlPlay.fromCase(cases.restored);
    const save = HtmlLocator.role("button", { name: "Save title" });
    yield* play.type(HtmlLocator.label("Note title"), "Next note");
    yield* play.type(HtmlLocator.label("Rename title"), "Keep this edit");
    yield* play.click(save);
    yield* play.expect(Locator.text("Editing revision 1")).toExist();
    yield* play.expect(Locator.text("Draft based on revision 2")).toExist();
    yield* play.expect(HtmlLocator.label("Rename title")).toHaveValue("Keep this edit");
    yield* play.click(save);
    yield* play.expect(HtmlLocator.role("button", { name: "Keep this edit" })).toExist();
    yield* play.expect(HtmlLocator.label("Note title")).toHaveValue("Next note");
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

test.each([
  { title: "New", revision: 2 },
  { title: "Unexpected", revision: 1 },
])(
  "a create reply with title $title at revision $revision preserves the drafts for reconciliation",
  (reply) =>
    Effect.gen(function* () {
      const story = yield* Story.make(NotesApp, props);
      const selected = decodeNote({ id: "one", title: "Existing", revision: 1 });
      const impossible = decodeNote({ id: "two", ...reply });
      story.loaded("notes", [selected]);
      story
        .send(Message.Selected({ note: selected }))
        .send(Message.ChangedDraft({ title: "Local edit" }))
        .send(Message.ChangedCreate({ title: " New " }))
        .send(Message.SubmittedCreate())
        .expectExact(Create.make({ request: first, title: " New " }));
      story.resolve(Create, Message.Created({ request: first, note: impossible }));
      expect(story.model.workspace._tag).toBe("RefreshRequired");
      expect(story.model.workspace.createTitle).toBe(" New ");
      expect(story.model.workspace.editor?.draft).toBe("Local edit");
      story.send(Message.RequestedRefresh()).expectExact(Refresh.make({ request: second }));
      story.resolve(Refresh, Message.Refreshed({ request: second, notes: [selected] }));
      expect(story.model.workspace._tag).toBe("Ready");
    }).pipe(Effect.scoped, Effect.runPromise),
);

test.each([
  { id: "two", title: "Local edit" },
  { id: "one", title: "Unexpected" },
])("a contradictory rename reply for $id with title $title requires a refresh", (reply) =>
  Effect.gen(function* () {
    const story = yield* Story.make(NotesApp, props);
    const selected = decodeNote({ id: "one", title: "Existing", revision: 1 });
    const contradiction = decodeNote({ ...reply, revision: 2 });
    story.loaded("notes", [selected]);
    story
      .send(Message.Selected({ note: selected }))
      .send(Message.ChangedDraft({ title: " Local edit " }))
      .send(Message.SubmittedRename());
    story.resolve(
      Rename,
      Message.Renamed({
        request: first,
        target: selected.id,
        revision: selected.revision,
        note: contradiction,
      }),
    );
    expect(story.model.workspace._tag).toBe("RefreshRequired");
    expect(story.model.workspace.editor?.note).toEqual(selected);
    expect(story.model.workspace.editor?.draft).toBe(" Local edit ");
  }).pipe(Effect.scoped, Effect.runPromise),
);
