import { Note } from "@repo/core/contract";
import { Layer, Schema } from "effect";
import { Case } from "effect/ui/testing";
import { NotesApp } from "./NotesApp.ts";
import { AppLayers } from "./handlers.ts";
import { Message } from "./interaction.ts";
import { notesFixtureLayer } from "./notesFixture.ts";

const decodeNote = Schema.decodeSync(Note);
const roadmap = decodeNote({ id: "roadmap", title: "Roadmap", revision: 1 });
const currentRoadmap = decodeNote({
  ...roadmap,
  title: "Roadmap from another editor",
  revision: 2,
});

export const notesCases = Case.make(NotesApp, {
  empty: { props: {}, layer: AppLayers.pipe(Layer.provide(notesFixtureLayer())) },
  editing: {
    props: {},
    messages: [Message.Selected({ note: roadmap })],
    layer: AppLayers.pipe(Layer.provide(notesFixtureLayer([roadmap]))),
  },
  "rename-conflict": {
    props: {},
    messages: [
      Message.Selected({ note: roadmap }),
      Message.ChangedDraft({ title: "My roadmap draft" }),
    ],
    layer: AppLayers.pipe(Layer.provide(notesFixtureLayer([currentRoadmap]))),
  },
});
