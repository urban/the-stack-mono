import { AsyncResult } from "effect/reactivity";
import { Html } from "effect/ui/html";
import { invalidTitleMessage, isValidTitle, normalizeTitle } from "@repo/core";
import type { Note } from "@repo/core/contract";
import { Button } from "./components/Button.ts";
import {
  AllNotes,
  Create,
  Editor,
  Message,
  Model,
  Refresh,
  Rename,
  RequestId,
  Workspace,
} from "./interaction.ts";

type State = typeof Workspace.Type;
type Draft = typeof Editor.Type;

const conflictNotice =
  "This note changed elsewhere. Your draft is preserved; review the current revision before saving again.";
const missingNotice = "This note is missing. Copy your draft or refresh to check again.";

const editing = (note: Note) => Editor.Editing({ note, draft: note.title });
const dirty = (editor: Draft | undefined) =>
  editor !== undefined && (editor._tag === "Missing" || editor.draft !== editor.note.title);

const ready = Workspace.guards.Ready;
const valid = (title: string) => isValidTitle(normalizeTitle(title));
const canCreate = (state: State) => ready(state) && valid(state.createTitle);
const canSelect = (state: State) => ready(state) && !dirty(state.editor);
const canDiscard = (state: State) => ready(state) && dirty(state.editor);
const canRefresh = (state: State) => ready(state) || state._tag === "RefreshRequired";
const renameCandidate = (state: State) =>
  ready(state) && state.editor && state.editor._tag !== "Missing" && valid(state.editor.draft)
    ? state.editor
    : undefined;

const nextRequest = (model: typeof Model.Type) => RequestId.make(model.request + 1);

const pendingRename = (
  model: typeof Model.Type,
  result: typeof Message.cases.Renamed.Type | typeof Message.cases.RenameFailed.Type,
) => {
  const state = model.workspace;
  return state._tag === "Saving" &&
    model.request === result.request &&
    state.editor.note.id === result.target &&
    state.editor.note.revision === result.revision
    ? state
    : undefined;
};

const reconcile = (editor: Draft | undefined, notes: ReadonlyArray<Note>) => {
  if (!editor) {
    return undefined;
  }
  const current = notes.find((note) => note.id === editor.note.id);
  if (!current) {
    return dirty(editor) ? Editor.Missing(editor) : undefined;
  }
  if (!dirty(editor) || current.title === editor.draft) {
    return editing(current);
  }

  const baseRevision = editor._tag === "Conflict" ? editor.baseRevision : editor.note.revision;
  const draft = { note: current, draft: editor.draft };
  return current.revision === baseRevision
    ? Editor.Editing(draft)
    : Editor.Conflict({ ...draft, baseRevision });
};

const uncertain = (state: State) => ({
  workspace: Workspace.RefreshRequired(state),
  notice: "The write outcome is uncertain. Refresh and inspect the notes before trying again.",
});

const rejected = (state: State, error: (typeof Message.cases.CreateFailed.Type)["error"]) =>
  typeof error === "string"
    ? uncertain(state)
    : {
        workspace: Workspace.Ready(state),
        notice:
          error._tag === "InvalidTitle"
            ? error.message
            : "Could not save the note. Check the local server.",
      };

export const NotesApp = Html.component({
  name: "StackNotes",
  model: Model,
  message: Message,
  queries: { notes: { query: AllNotes, args: () => ({}) } },
}).make({
  init: () => ({
    workspace: Workspace.Ready({ createTitle: "", editor: undefined }),
    request: RequestId.make(0),
    notice: "",
  }),
  update: {
    ChangedCreate: ($, { title }) => {
      const state = $.model.workspace;
      return ready(state)
        ? $.evolve({ workspace: Workspace.Ready({ ...state, createTitle: title }) })
        : $.model;
    },
    ChangedDraft: ($, { title }) => {
      const state = $.model.workspace;
      if (!ready(state) || !state.editor) {
        return $.model;
      }
      return $.evolve({
        workspace: Workspace.Ready({ ...state, editor: { ...state.editor, draft: title } }),
      });
    },
    Selected: ($, { note }) => {
      const state = $.model.workspace;
      return canSelect(state)
        ? $.evolve({ workspace: Workspace.Ready({ ...state, editor: editing(note) }), notice: "" })
        : $.model;
    },
    DiscardedDraft: ($) => {
      const state = $.model.workspace;
      if (!canDiscard(state) || !state.editor) {
        return $.model;
      }
      const editor = state.editor._tag === "Missing" ? undefined : editing(state.editor.note);
      return $.evolve({ workspace: Workspace.Ready({ ...state, editor }), notice: "" });
    },
    SubmittedCreate: ($) => {
      const state = $.model.workspace;
      if (!canCreate(state)) {
        return $.model;
      }
      const request = nextRequest($.model);
      return $.evolve({ workspace: Workspace.Creating(state), request, notice: "Creating…" }).run(
        Create.make({ request, title: state.createTitle }),
      );
    },
    SubmittedRename: ($) => {
      const state = $.model.workspace;
      const editor = renameCandidate(state);
      if (!editor) {
        return $.model;
      }
      const request = nextRequest($.model);
      return $.evolve({
        workspace: Workspace.Saving({ ...state, editor }),
        request,
        notice: "Saving…",
      }).run(Rename.make({ request, note: { ...editor.note, title: editor.draft } }));
    },
    Created: ($, { request, note }) => {
      const state = $.model.workspace;
      if (state._tag !== "Creating" || request !== $.model.request) {
        return $.model;
      }
      if (note.revision !== 1 || note.title !== normalizeTitle(state.createTitle)) {
        return $.evolve(uncertain(state));
      }
      const editor = dirty(state.editor) ? state.editor : editing(note);
      return $.evolve({
        workspace: Workspace.Ready({ editor, createTitle: "" }),
        notice: "Note saved.",
      });
    },
    CreateFailed: ($, { request, error }) => {
      const state = $.model.workspace;
      return state._tag === "Creating" && request === $.model.request
        ? $.evolve(rejected(state, error))
        : $.model;
    },
    Renamed: ($, result) => {
      const state = pendingRename($.model, result);
      if (!state) {
        return $.model;
      }
      if (
        result.note.id !== result.target ||
        result.note.revision !== result.revision + 1 ||
        result.note.title !== normalizeTitle(state.editor.draft)
      ) {
        return $.evolve(uncertain(state));
      }
      return $.evolve({
        workspace: Workspace.Ready({ ...state, editor: editing(result.note) }),
        notice: "Note saved.",
      });
    },
    RenameFailed: ($, result) => {
      const state = pendingRename($.model, result);
      if (!state) {
        return $.model;
      }
      const { error } = result;
      if (typeof error === "string") {
        return $.evolve(uncertain(state));
      }
      switch (error._tag) {
        case "RevisionConflict": {
          // Restoring a workspace can make the authoritative revision lower than the draft's.
          if (error.current.id !== result.target || error.current.revision === result.revision) {
            return $.evolve(uncertain(state));
          }
          const editor = Editor.Conflict({
            note: error.current,
            draft: state.editor.draft,
            baseRevision:
              state.editor._tag === "Conflict" ? state.editor.baseRevision : result.revision,
          });
          return $.evolve({
            workspace: Workspace.Ready({ ...state, editor }),
            notice: conflictNotice,
          });
        }
        case "NoteNotFound":
          return error.id === result.target
            ? $.evolve({
                workspace: Workspace.Ready({ ...state, editor: Editor.Missing(state.editor) }),
                notice: missingNotice,
              })
            : $.evolve(uncertain(state));
        case "InvalidTitle":
        case "StorageFailure":
          return $.evolve(rejected(state, error));
      }
    },
    RequestedRefresh: ($) => {
      const state = $.model.workspace;
      if (!canRefresh(state)) {
        return $.model;
      }
      const request = nextRequest($.model);
      return $.evolve({
        workspace: Workspace.Refreshing(state),
        request,
        notice: "Refreshing…",
      }).run(Refresh.make({ request }));
    },
    Refreshed: ($, { request, notes }) => {
      const state = $.model.workspace;
      if (state._tag !== "Refreshing" || request !== $.model.request) {
        return $.model;
      }
      const editor = reconcile(state.editor, notes);
      const notice =
        editor?._tag === "Conflict"
          ? conflictNotice
          : editor?._tag === "Missing"
            ? missingNotice
            : "Refreshed. Inspect the authoritative notes before repeating an uncertain write.";
      return $.evolve({ workspace: Workspace.Ready({ ...state, editor }), notice });
    },
    RefreshFailed: ($, { request }) => {
      const state = $.model.workspace;
      return state._tag === "Refreshing" && request === $.model.request
        ? $.evolve({
            workspace: Workspace.RefreshRequired(state),
            notice: "Refresh failed. Check the local server and refresh again before writing.",
          })
        : $.model;
    },
  },
  view: (h, model) => {
    const state = model.workspace;
    const { editor } = state;
    const titleHint = (title: string) =>
      title.length > 0 && !valid(title)
        ? h.p.attr("role", "alert").children(invalidTitleMessage(title))
        : undefined;
    return h.main(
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
            .disabled(!ready(state))
            .value(state.createTitle)
            .on("input", (event) => Message.ChangedCreate({ title: event.value })),
          titleHint(state.createTitle),
          Button(h, {
            variant: "primary",
            onPress: Message.SubmittedCreate(),
            disabled: !canCreate(state),
            busy: state._tag === "Creating",
          }).children("Create note"),
        ),
      ),
      h.div.class("workspace").children(
        h.section.attr("aria-label", "Your notes").children(
          h.h2("Your notes"),
          Button(h, {
            variant: "outline",
            onPress: Message.RequestedRefresh(),
            disabled: !canRefresh(state),
            busy: state._tag === "Refreshing",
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
                          disabled: !canSelect(state),
                        }).children(note.title),
                        h.small(`Revision ${note.revision}`),
                      ),
                    ),
                  ),
          }),
        ),
        h.section.attr("aria-label", "Note editor").children(
          h.h2("Note editor"),
          editor
            ? h.form.on("submit", Message.SubmittedRename()).children(
                h.p(`Editing revision ${editor.note.revision}`),
                ...(editor._tag !== "Conflict"
                  ? []
                  : [h.p(`Draft based on revision ${editor.baseRevision}`)]),
                h.label.attr("for", "edit-title").children("Rename title"),
                h.textarea
                  .attr("rows", "1")
                  .attr("id", "edit-title")
                  .disabled(!ready(state))
                  .value(editor.draft)
                  .on("input", (event) => Message.ChangedDraft({ title: event.value })),
                titleHint(editor.draft),
                Button(h, {
                  variant: "primary",
                  onPress: Message.SubmittedRename(),
                  disabled: !renameCandidate(state),
                  busy: state._tag === "Saving",
                }).children("Save title"),
                dirty(editor)
                  ? Button(h, {
                      variant: "tertiary",
                      onPress: Message.DiscardedDraft(),
                      disabled: !canDiscard(state),
                    }).children("Discard changes")
                  : undefined,
                editor._tag === "Missing" ? h.p(missingNotice) : undefined,
              )
            : h.p("Select a note to edit its title."),
        ),
      ),
      h.p.attr("role", "status").attr("aria-live", "polite").children(model.notice),
      h.footer(
        "Model → Message → Command → RPC → core operation → SQLite. Inspect messages with the Effect UI inspector; follow backend spans through OTLP.",
      ),
    );
  },
});
