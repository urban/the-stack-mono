import { Effect, Layer, Match, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Query, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Note, NoteRevision, RenameInput } from "@repo/core/contract";
import { NotesClient } from "./client.ts";
import { Button } from "./components/Button.ts";

const conflictNotice =
  "This note changed elsewhere. Your draft is preserved; review the current revision before saving again.";

const NotesTag = Query.Tag("notes");

export class AllNotes extends Query.Service<AllNotes>()("notes/AllNotes", {
  args: {},
  success: Schema.Array(Note),
  error: Schema.String,
  tags: [NotesTag],
  staleTime: "5 seconds",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* NotesClient;

      return () => client.list.pipe(Effect.mapError(String));
    }),
  );
}

export const Message = UiSchema.TaggedEnum({
  ChangedCreate: { title: Schema.String },
  ChangedDraft: { title: Schema.String },
  Selected: { note: Note },
  SubmittedCreate: {},
  SubmittedRename: {},
  Succeeded: { note: Note },
  Conflicted: { current: Note },
  Rejected: { reason: Schema.String },
  Refreshed: { notes: Schema.Array(Note) },
  RefreshFailed: {},
  RequestedRefresh: {},
  Uncertain: {},
});

export const Model = Schema.Struct({
  createTitle: Schema.String,
  selected: Schema.NullOr(Note),
  draftBaseRevision: Schema.NullOr(NoteRevision),
  draft: Schema.String,
  phase: Schema.Literals([
    "idle",
    "creating",
    "editing",
    "saving",
    "conflict",
    "failed",
    "uncertain",
    "refreshing",
  ]),
  notice: Schema.String,
});

const busy = (phase: typeof Model.Type.phase) =>
  phase === "creating" || phase === "saving" || phase === "uncertain" || phase === "refreshing";

export class Create extends Command.Service<Create>()("notes/Create", {
  args: { title: Schema.String },
  success: Message,
  invalidates: () => [NotesTag],
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* NotesClient;

      return (args) =>
        client.create(args.title).pipe(
          Effect.match({
            onSuccess: (note) => Message.Succeeded({ note }),
            onFailure: (error) =>
              Match.value(error).pipe(
                Match.tag("RpcClientError", () => Message.Uncertain()),
                Match.orElse((failure) => Message.Rejected({ reason: String(failure) })),
              ),
          }),
        );
    }),
  );
}

export class Rename extends Command.Service<Rename>()("notes/Rename", {
  args: { note: RenameInput },
  success: Message,
  invalidates: () => [NotesTag],
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* NotesClient;

      return (args) =>
        client.rename(args.note).pipe(
          Effect.match({
            onSuccess: (note) => Message.Succeeded({ note }),
            onFailure: (error) =>
              Match.value(error).pipe(
                Match.tag("RpcClientError", () => Message.Uncertain()),
                Match.tag("RevisionConflict", (conflict) =>
                  Message.Conflicted({ current: conflict.current }),
                ),
                Match.orElse((failure) => Message.Rejected({ reason: String(failure) })),
              ),
          }),
        );
    }),
  );
}

export class Refresh extends Command.Service<Refresh>()("notes/Refresh", { success: Message }) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const query = yield* AllNotes;

      return () =>
        AllNotes.invalidate().pipe(
          Effect.andThen(AllNotes.get({}).pipe(Effect.provideService(AllNotes, query))),
          Effect.match({
            onSuccess: (notes) => Message.Refreshed({ notes }),
            onFailure: () => Message.RefreshFailed(),
          }),
        );
    }),
  );
}

export const AppLayers = Layer.mergeAll(
  Create.layer,
  Rename.layer,
  Refresh.layer,
  Query.layer(),
).pipe(Layer.provideMerge(AllNotes.layer));

export const NotesApp = Html.component({
  name: "StackNotes",
  model: Model,
  message: Message,
  queries: { notes: { query: AllNotes, args: () => ({}) } },
}).make({
  init: () => ({
    createTitle: "",
    selected: null,
    draftBaseRevision: null,
    draft: "",
    phase: "idle",
    notice: "",
  }),
  update: {
    ChangedCreate: ($, message) =>
      busy($.model.phase) ? $.model : $.evolve({ createTitle: message.title }),
    ChangedDraft: ($, message) =>
      busy($.model.phase) ? $.model : $.evolve({ draft: message.title }),
    Selected: ($, message) =>
      busy($.model.phase)
        ? $.model
        : $.evolve({
            selected: message.note,
            draftBaseRevision: null,
            draft: message.note.title,
            phase: "editing",
            notice: "",
          }),
    SubmittedCreate: ($) =>
      busy($.model.phase)
        ? $.model
        : $.evolve({ phase: "creating", notice: "Creating…" }).run(
            Create.make({ title: $.model.createTitle }),
          ),
    SubmittedRename: ($) =>
      busy($.model.phase) || !$.model.selected
        ? $.model
        : $.evolve({ phase: "saving", notice: "Saving…" }).run(
            Rename.make({ note: { ...$.model.selected, title: $.model.draft } }),
          ),
    Succeeded: ($, message) =>
      $.model.phase !== "creating" &&
      $.model.selected !== null &&
      $.model.selected.id !== message.note.id
        ? $.model
        : $.evolve({
            selected: message.note,
            draftBaseRevision: null,
            draft: message.note.title,
            createTitle: "",
            phase: "editing",
            notice: "Note saved.",
          }),
    Conflicted: ($, message) =>
      $.model.selected?.id !== message.current.id
        ? $.model
        : $.evolve({
            selected: message.current,
            draftBaseRevision: $.model.draftBaseRevision ?? $.model.selected.revision,
            phase: "conflict",
            notice: conflictNotice,
          }),
    Rejected: ($, message) => $.evolve({ phase: "failed", notice: message.reason }),
    RequestedRefresh: ($) =>
      busy($.model.phase) && $.model.phase !== "uncertain"
        ? $.model
        : $.evolve({ phase: "refreshing", notice: "Refreshing…" }).run(Refresh.make()),
    Refreshed: ($, message) => {
      const selected = message.notes.find((note) => note.id === $.model.selected?.id) ?? null;

      const previous = $.model.selected;
      const dirty = previous !== null && $.model.draft !== previous.title;
      if (selected && dirty && selected.title !== $.model.draft) {
        const base = $.model.draftBaseRevision ?? previous.revision;
        if (selected.revision !== base) {
          return $.evolve({
            selected,
            draftBaseRevision: base,
            phase: "conflict",
            notice: conflictNotice,
          });
        }
      }

      return $.evolve({
        selected,
        draftBaseRevision: null,
        draft: selected && dirty ? $.model.draft : (selected?.title ?? ""),
        phase: selected ? "editing" : "idle",
        notice: "Refreshed. Inspect the authoritative notes before repeating an uncertain write.",
      });
    },
    RefreshFailed: ($) =>
      $.evolve({
        phase: "uncertain",
        notice: "Refresh failed. Check the local server and refresh again before writing.",
      }),
    Uncertain: ($) =>
      $.evolve({
        phase: "uncertain",
        notice:
          "The write outcome is uncertain. Refresh and inspect the notes before trying again.",
      }),
  },
  view: (h, model) =>
    h.main(
      h.header(
        h.p.class("eyebrow").children("THE STACK / RUNNABLE REFERENCE"),
        h.h1("Notes, with clear owners."),
        h.p(
          "One capability. A local server, an Effect UI app, and a CLI. SQLite keeps the record.",
        ),
      ),
      h.section.attr("aria-label", "Create a note").children(
        h.h2("Create a note"),
        h.form.on("submit", Message.SubmittedCreate()).children(
          h.label.attr("for", "new-title").children("Note title"),
          h.textarea
            .attr("rows", "1")
            .attr("id", "new-title")
            .disabled(busy(model.phase))
            .value(model.createTitle)
            .on("input", (event) => Message.ChangedCreate({ title: event.value })),
          Button(h, {
            variant: "primary",
            onPress: Message.SubmittedCreate(),
            disabled: busy(model.phase) || model.createTitle.trim().length === 0,
            busy: model.phase === "creating",
          }).children("Create note"),
        ),
      ),
      h.div.class("workspace").children(
        h.section.attr("aria-label", "Your notes").children(
          h.h2("Your notes"),
          Button(h, {
            variant: "outline",
            onPress: Message.RequestedRefresh(),
            disabled: busy(model.phase) && model.phase !== "uncertain",
            busy: model.phase === "refreshing",
          }).children("Refresh"),
          AsyncResult.match(h.queries.notes, {
            onInitial: () => h.p("Loading notes…"),
            onFailure: () =>
              h.p.attr("role", "alert").children("Could not load notes. Check the local server."),
            onSuccess: (result) =>
              result.value.length === 0
                ? h.p("No notes yet. Create your first one.")
                : h.ul(
                    result.value.map((note) =>
                      h.li.key(note.id).children(
                        Button(h, {
                          variant: "secondary",
                          onPress: Message.Selected({ note }),
                          disabled: busy(model.phase),
                        }).children(note.title),
                        h.small(`Revision ${note.revision}`),
                      ),
                    ),
                  ),
          }),
        ),
        h.section.attr("aria-label", "Note editor").children(
          h.h2("Note editor"),
          model.selected
            ? h.form.on("submit", Message.SubmittedRename()).children(
                h.p(`Editing revision ${model.selected.revision}`),
                ...(model.draftBaseRevision === null
                  ? []
                  : [h.p(`Draft based on revision ${model.draftBaseRevision}`)]),
                h.label.attr("for", "edit-title").children("Rename title"),
                h.textarea
                  .attr("rows", "1")
                  .attr("id", "edit-title")
                  .disabled(busy(model.phase))
                  .value(model.draft)
                  .on("input", (event) => Message.ChangedDraft({ title: event.value })),
                Button(h, {
                  variant: "primary",
                  onPress: Message.SubmittedRename(),
                  disabled: busy(model.phase) || model.draft.trim().length === 0,
                  busy: model.phase === "saving",
                }).children("Save title"),
              )
            : h.p("Select a note to edit its title."),
        ),
      ),
      h.p.attr("role", "status").attr("aria-live", "polite").children(model.notice),
      h.footer(
        "Model → Message → Command → RPC → core operation → SQLite. Inspect messages with the Effect UI inspector; follow backend spans through OTLP.",
      ),
    ),
});
