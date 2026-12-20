import { Note } from "@repo/core/contract";
import { Effect, Schema } from "effect";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story, TestHost } from "effect/ui/testing";
import { expect, test } from "vitest";
import { notesCases } from "./NotesApp.cases.ts";
import { Create, Message, NotesApp, Refresh } from "./NotesApp.ts";

const props = {};
const decodeNote = Schema.decodeSync(Note);

test("Story prevents duplicate submissions and preserves a conflicting draft", () =>
  Effect.gen(function* () {
    const story = yield* Story.make(NotesApp, props);
    story.loaded("notes", []);
    story
      .send(Message.ChangedCreate({ title: "First" }))
      .send(Message.SubmittedCreate())
      .expectExact(Create.make({ title: "First" }));
    story.keepPending(Create).send(Message.SubmittedCreate()).send(Message.RequestedRefresh());
    expect(story.pending).toHaveLength(1);
    story.resolve(
      Create,
      Message.Succeeded({ note: decodeNote({ id: "one", title: "First", revision: 1 }) }),
    );
    story.loaded("notes", [decodeNote({ id: "one", title: "First", revision: 1 })]);
    story.send(Message.ChangedDraft({ title: "My draft" })).send(
      Message.Conflicted({
        current: decodeNote({ id: "one", title: "Changed elsewhere", revision: 2 }),
      }),
    );
    expect(story.model.draft).toBe("My draft");
    expect(story.model.phase).toBe("conflict");
    story.send(
      Message.Succeeded({ note: decodeNote({ id: "other", title: "Old result", revision: 1 }) }),
    );
    expect(story.model.selected?.id).toBe("one");
  }).pipe(Effect.scoped, Effect.runPromise));

test("Scene derives create eligibility from the Model", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(NotesApp, props);
    scene.loaded("notes", []);
    const create = HtmlLocator.role("button", { name: "Create note" });
    scene.expect(create).toBeDisabled();
    scene.type(HtmlLocator.label("Note title"), "A note");
    scene.expect(create).toBeDisabled(false);
    scene.click(create).expectExact(Create.make({ title: "A note" }));
    scene.expect(create).toBeDisabled();
    scene.resolve(
      Create,
      Message.Succeeded({ note: decodeNote({ id: "scene", title: "A note", revision: 1 }) }),
    );
    scene.loaded("notes", [decodeNote({ id: "scene", title: "A note", revision: 1 })]);
  }).pipe(Effect.scoped, Effect.runPromise));

test("Play creates and renames a note from the empty workbench case", () =>
  Effect.gen(function* () {
    const play = yield* HtmlPlay.fromCase(notesCases.empty);
    yield* play.type(HtmlLocator.label("Note title"), "Play note");
    yield* play.click(HtmlLocator.role("button", { name: "Create note" }));
    yield* play.expect(HtmlLocator.role("status")).toHaveText("Note saved.");
    yield* play.type(HtmlLocator.label("Rename title"), "Renamed in Play");
    yield* play.click(HtmlLocator.role("button", { name: "Save title" }));
    yield* play
      .expect(HtmlLocator.role("button", { name: "Renamed in Play" }))
      .toHaveText("Renamed in Play");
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

test("a lost acknowledgment blocks blind replay until the user reconciles", () =>
  Effect.gen(function* () {
    const story = yield* Story.make(NotesApp, props);
    story.loaded("notes", []);
    story
      .send(Message.ChangedCreate({ title: "Roadmap" }))
      .send(Message.SubmittedCreate())
      .expectExact(Create.make({ title: "Roadmap" }));
    story.resolve(Create, Message.Uncertain());
    story.send(Message.SubmittedCreate());
    expect(story.pending).toHaveLength(0);
    expect(story.model.phase).toBe("uncertain");
    expect(story.model.createTitle).toBe("Roadmap");
    story.send(Message.RequestedRefresh()).expectExact(Refresh.make());
    story.resolve(
      Refresh,
      Message.Refreshed({ notes: [decodeNote({ id: "created", title: "Roadmap", revision: 1 })] }),
    );
    expect(story.pending).toHaveLength(0);
    expect(story.model.phase).toBe("idle");
  }).pipe(Effect.scoped, Effect.runPromise));
