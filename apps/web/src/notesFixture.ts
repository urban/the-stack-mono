import { Effect, Layer } from "effect";
import { createNote, listNotes, renameNote } from "@repo/core";
import { NoteId } from "@repo/core/contract";
import type { Caller, Note, NotesStore } from "@repo/core/contract";
import { notesTestLayer } from "@repo/core/testing";
import { NotesClient } from "./client.ts";

export const notesFixtureLayer = (initial: ReadonlyArray<Note> = []) =>
  Layer.effect(
    NotesClient,
    Effect.gen(function* () {
      const services = yield* Effect.context<Caller | NotesStore>();
      let nextId = 1;
      return NotesClient.of({
        list: listNotes.pipe(Effect.provide(services)),
        create: (title) =>
          Effect.suspend(() => createNote(NoteId.make(`workbench-note-${nextId++}`), title)).pipe(
            Effect.provide(services),
          ),
        rename: ({ id, revision, title }) =>
          renameNote(id, revision, title).pipe(Effect.provide(services)),
      });
    }),
  ).pipe(Layer.provide(notesTestLayer(initial)));
