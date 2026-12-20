import { Context, Effect, Latch, Layer, Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Dialog } from "effect/ui/kit";
import { Case } from "effect/ui/testing";
import { Note, StorageFailure } from "@repo/core/contract";
import { NotesClient } from "./client.ts";
import { Button } from "./components/Button.ts";
import { notesFixtureLayer } from "./notesFixture.ts";
import "./NoteDrawer.css";

const roadmap = Schema.decodeSync(Note)({ id: "roadmap", title: "Roadmap", revision: 2 });

const Content = UiSchema.TaggedEnum({ Loading: {}, Ready: { note: Note }, Failed: {} });

const Message = UiSchema.TaggedEnum({
  Opened: {},
  Closed: {},
  ReleaseResponse: {},
  Completed: { request: Schema.Int, content: Content },
});

class ResponseGate extends Context.Service<ResponseGate, Latch.Latch>()("workbench/ResponseGate") {}

class LoadNote extends Command.Service<LoadNote>()("workbench/LoadNote", {
  args: { request: Schema.Int },
  success: Message,
}) {}

class ReleaseResponse extends Command.Service<ReleaseResponse>()("workbench/ReleaseResponse", {}) {}

const drawerLayer = (failFirst = false) =>
  Layer.merge(
    LoadNote.toLayer(
      Effect.gen(function* () {
        const gate = yield* ResponseGate;
        const notes = yield* NotesClient;
        return ({ request }) => {
          const list =
            failFirst && request === 1
              ? Effect.fail(new StorageFailure({ message: "Fixture load failed." }))
              : notes.list;
          return gate.whenOpen(list).pipe(
            Effect.match({
              onSuccess: (items) => {
                const note = items.find(({ id }) => id === roadmap.id);
                return note ? Content.Ready({ note }) : Content.Failed();
              },
              onFailure: () => Content.Failed(),
            }),
            Effect.map((content) => Message.Completed({ request, content })),
          );
        };
      }),
    ),
    ReleaseResponse.toLayer(
      Effect.gen(function* () {
        const gate = yield* ResponseGate;
        return () => Effect.asVoid(gate.open);
      }),
    ),
  ).pipe(
    Layer.provide(
      Layer.merge(Layer.effect(ResponseGate, Latch.make()), notesFixtureLayer([roadmap])),
    ),
  );

const NoteDrawer = Html.component({
  name: "NoteDrawer",
  props: Schema.Struct({ instructions: Schema.String }),
  model: Schema.Struct({
    open: Schema.Boolean,
    request: Schema.Int,
    content: Content,
    released: Schema.Boolean,
    ignored: Schema.Boolean,
  }),
  message: Message,
}).make({
  init: () => ({
    open: false,
    request: 0,
    content: Content.Loading(),
    released: false,
    ignored: false,
  }),
  update: {
    Opened: ($) => {
      const request = $.model.request + 1;
      return $.evolve({ open: true, request, content: Content.Loading(), ignored: false }).run(
        LoadNote.make({ request }),
      );
    },
    Closed: ($) => $.evolve({ open: false }),
    ReleaseResponse: ($) =>
      $.model.released ? $.model : $.evolve({ released: true }).run(ReleaseResponse.make()),
    Completed: ($, { request, content }) => {
      if (request !== $.model.request) {
        return $.model;
      }
      return $.model.open ? $.evolve({ content }) : $.evolve({ ignored: true });
    },
  },
  view: (h, model) => {
    const release = () =>
      Button(h, { variant: "outline", onPress: Message.ReleaseResponse() }).children(
        "Release response",
      );
    return h.main(
      h.h1("Note drawer"),
      h.p(h.props.instructions),
      Dialog(h, {
        props: { open: model.open },
        onEmit: {
          RequestedOpen: () => Message.Opened(),
          RequestedClose: () => Message.Closed(),
          Settled: () => undefined,
        },
        view: (dialog) =>
          h.div(
            h.div
              .class("drawer-actions")
              .children(
                Button(h, { variant: "secondary", element: dialog.trigger(h.button) }).children(
                  roadmap.title,
                ),
                model.request > 0 && !model.open && !model.released ? release() : undefined,
              ),
            dialog.portal(h.div)?.children(
              dialog.backdrop(h.div.class("drawer-backdrop")),
              dialog.viewport(h.div.class("drawer-viewport")).children(
                dialog.popup(h.div.class("drawer-panel")).children(
                  h.div
                    .class("drawer-heading")
                    .children(
                      dialog.title(h.h2).children(roadmap.title),
                      Button(h, { variant: "tertiary", element: dialog.close(h.button) }).children(
                        "Close drawer",
                      ),
                    ),
                  Content.match(model.content, {
                    Loading: () =>
                      h.div(
                        h.p.attr("role", "status").children("Loading note…"),
                        h.div.class("drawer-skeleton").attr("aria-hidden", "true"),
                        model.released ? undefined : release(),
                      ),
                    Ready: ({ note }) =>
                      h.div
                        .class("drawer-note")
                        .children(h.p(note.title), h.small(`Revision ${note.revision}`)),
                    Failed: () =>
                      h.div(
                        h.p.attr("role", "alert").children("Could not load the note."),
                        Button(h, { variant: "primary", onPress: Message.Opened() }).children(
                          "Retry",
                        ),
                      ),
                  }),
                ),
              ),
            ),
          ),
      }),
      model.ignored
        ? h.p.attr("role", "status").children("Response ignored after close.")
        : undefined,
    );
  },
});

export const noteDrawerCases = Case.make(NoteDrawer, {
  loading: {
    props: { instructions: "The drawer starts open with the note request held pending." },
    messages: [Message.Opened()],
    layer: drawerLayer(),
  },
  "open-and-load": {
    props: { instructions: "Open Roadmap, then release the response from inside the drawer." },
    layer: drawerLayer(),
  },
  "close-while-loading": {
    props: { instructions: "Open Roadmap, close it with Escape, then release the response." },
    layer: drawerLayer(),
  },
  "error-and-retry": {
    props: { instructions: "The first request fails. Select Retry to load the note." },
    messages: [Message.Opened(), Message.ReleaseResponse()],
    layer: drawerLayer(true),
  },
});
