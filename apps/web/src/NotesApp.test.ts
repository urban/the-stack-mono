import { Effect, Layer } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Story, TestHost } from "effect/ui/testing";
import { expect, test } from "vitest";
import type { Caller, NotesStore } from "@stack/core/contract";
import { createNote, listNotes, renameNote } from "@stack/core";
import { notesTestLayer } from "@stack/core/testing";
import { AppLayers, Create, Message, NotesApp } from "./NotesApp.ts";
import { NotesClient } from "./client.ts";

const props = {};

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
    story.resolve(Create, Message.Succeeded({ note: { id: "one", title: "First", revision: 1 } }));
    story.loaded("notes", [{ id: "one", title: "First", revision: 1 }]);
    story
      .send(Message.ChangedDraft({ title: "My draft" }))
      .send(
        Message.Conflicted({ current: { id: "one", title: "Changed elsewhere", revision: 2 } }),
      );
    expect(story.model.draft).toBe("My draft");
    expect(story.model.phase).toBe("conflict");
    story.send(Message.Succeeded({ note: { id: "other", title: "Old result", revision: 1 } }));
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
      Message.Succeeded({ note: { id: "scene", title: "A note", revision: 1 } }),
    );
    scene.loaded("notes", [{ id: "scene", title: "A note", revision: 1 }]);
  }).pipe(Effect.scoped, Effect.runPromise));

const ClientTest = Layer.effect(
  NotesClient,
  Effect.gen(function* () {
    const context = yield* Effect.context<Caller | NotesStore>();

    return NotesClient.of({
      list: listNotes.pipe(Effect.provide(context)),
      create: (title) => createNote("play-note", title).pipe(Effect.provide(context)),
      rename: (note) =>
        renameNote(note.id, note.revision, note.title).pipe(Effect.provide(context)),
    });
  }),
).pipe(Layer.provide(notesTestLayer()));

test("Play executes real Commands through controlled production contracts", () =>
  Effect.gen(function* () {
    const app = NotesApp.pipe(Component.provide(AppLayers));
    const play = yield* HtmlPlay.make(app, props);
    yield* play.type(HtmlLocator.label("Note title"), "Play note");
    yield* play.click(HtmlLocator.role("button", { name: "Create note" }));
    yield* play.expect(HtmlLocator.role("status")).toHaveText("Saved to SQLite.");
    yield* play.type(HtmlLocator.label("Rename title"), "Renamed in Play");
    yield* play.click(HtmlLocator.role("button", { name: "Save title" }));
    yield* play
      .expect(HtmlLocator.role("button", { name: "Renamed in Play" }))
      .toHaveText("Renamed in Play");
  }).pipe(
    Effect.provide(ClientTest.pipe(Layer.provideMerge(TestHost.layer()))),
    Effect.scoped,
    Effect.runPromise,
  ));
