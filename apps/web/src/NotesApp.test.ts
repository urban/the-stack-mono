import { expect, it, layer } from "@effect/vitest";
import { Note, RevisionConflict } from "@repo/core/contract";
import { Effect, Layer, Schema } from "effect";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Case, Locator, Story, TestHost } from "effect/ui/testing";
import { AppLayers } from "./handlers.ts";
import { notesFixtureLayer } from "./notesFixture.ts";
import { notesCases } from "./NotesApp.cases.ts";
import { Create, Message, Refresh, Rename, RequestId } from "./interaction.ts";
import { NotesApp } from "./NotesApp.ts";

const props = {};
const makeStory = Story.make(NotesApp, props);
const decodeNote = Schema.decodeSync(Note);

const first = RequestId.make(1);
const second = RequestId.make(2);
const third = RequestId.make(3);

it.effect(
  "Story ignores duplicate submits and late rename outcomes, even on the same revision",
  () =>
    Effect.gen(function* () {
      const story = yield* makeStory;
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
    }),
);

const createTitle = HtmlLocator.label("Note title");
const renameTitle = HtmlLocator.label("Rename title");
const createButton = HtmlLocator.role("button", { name: "Create note" });
const saveButton = HtmlLocator.role("button", { name: "Save title" });

it.effect("Scene derives create eligibility from the Model", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(NotesApp, props);
    scene.loaded("notes", []);
    scene.expect(createButton).toBeDisabled();
    scene.type(createTitle, "A note");
    scene.expect(createButton).toBeDisabled(false);
    scene.click(createButton).expectExact(Create.make({ request: first, title: "A note" }));
    scene.expect(createButton).toBeDisabled();
    scene.resolve(
      Create,
      Message.Created({
        request: first,
        note: decodeNote({ id: "scene", title: "A note", revision: 1 }),
      }),
    );
    scene.loaded("notes", [decodeNote({ id: "scene", title: "A note", revision: 1 })]);
  }),
);

layer(TestHost.layer(), { buildPerTest: true, excludeTestServices: true })((it) => {
  it.effect("Play creates a note and renames it without clearing the next create draft", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.fromCase(notesCases.empty);
      yield* play.type(createTitle, " Play note ");
      yield* play.click(createButton);
      yield* play.expect(HtmlLocator.role("status")).toHaveText("Note saved.");
      yield* play.type(createTitle, "Tomorrow");
      yield* play.type(renameTitle, " Renamed in Play ");
      yield* play.click(saveButton);
      yield* play
        .expect(HtmlLocator.role("button", { name: "Renamed in Play" }))
        .toHaveText("Renamed in Play");
      yield* play.expect(createTitle).toHaveValue("Tomorrow");
    }),
  );

  it.effect("Play preserves the draft on a fixture conflict and saves it on retry", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.fromCase(notesCases["rename-conflict"]);
      yield* play.click(saveButton);
      yield* play.expect(renameTitle).toHaveValue("My roadmap draft");
      yield* play.expect(Locator.text("Editing revision 2")).toExist();
      yield* play.click(saveButton);
      yield* play.expect(Locator.text("Editing revision 3")).toExist();
      yield* play.expect(HtmlLocator.role("button", { name: "My roadmap draft" })).toExist();
    }),
  );

  it.effect("Play keeps both drafts and allows retry when the server has an earlier revision", () =>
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
      yield* play.type(createTitle, "Next note");
      yield* play.type(renameTitle, "Keep this edit");
      yield* play.click(saveButton);
      yield* play.expect(Locator.text("Editing revision 1")).toExist();
      yield* play.expect(Locator.text("Draft based on revision 2")).toExist();
      yield* play.expect(renameTitle).toHaveValue("Keep this edit");
      yield* play.click(saveButton);
      yield* play.expect(HtmlLocator.role("button", { name: "Keep this edit" })).toExist();
      yield* play.expect(createTitle).toHaveValue("Next note");
    }),
  );
});

it.effect("an uncertain create blocks replay through failed and stale refreshes", () =>
  Effect.gen(function* () {
    const story = yield* makeStory;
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
  }),
);

for (const reply of [
  { title: "New", revision: 2 },
  { title: "Unexpected", revision: 1 },
]) {
  it.effect(
    `a create reply with title ${reply.title} at revision ${reply.revision} preserves the drafts for reconciliation`,
    () =>
      Effect.gen(function* () {
        const story = yield* makeStory;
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
      }),
  );
}

for (const reply of [
  { id: "two", title: "Local edit" },
  { id: "one", title: "Unexpected" },
]) {
  it.effect(
    `a contradictory rename reply for ${reply.id} with title ${reply.title} requires a refresh`,
    () =>
      Effect.gen(function* () {
        const story = yield* makeStory;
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
      }),
  );
}
