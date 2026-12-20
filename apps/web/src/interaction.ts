import { Schema } from "effect";
import { Command, Query, UiSchema } from "effect/ui";
import {
  InvalidTitle,
  Note,
  NoteId,
  NoteNotFound,
  NoteRevision,
  RenameInput,
  RevisionConflict,
  StorageFailure,
} from "@repo/core/contract";

export const RequestId = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).pipe(
  Schema.brand("NotesRequestId"),
);

const open = { note: Note, draft: Schema.String };
export const Editor = UiSchema.TaggedEnum({
  Editing: open,
  Conflict: { ...open, baseRevision: NoteRevision },
  Missing: open,
});

const drafts = { createTitle: Schema.String, editor: Schema.UndefinedOr(Editor) };

// Keep both drafts through every operation. Only an open, writable editor can be saving.
export const Workspace = UiSchema.TaggedEnum({
  Ready: drafts,
  Creating: drafts,
  Saving: { ...drafts, editor: Schema.Union([Editor.cases.Editing, Editor.cases.Conflict]) },
  RefreshRequired: drafts,
  Refreshing: drafts,
});

export const Model = Schema.Struct({
  workspace: Workspace,
  request: RequestId,
  notice: Schema.String,
});

const ReadFailure = Schema.Literals(["StorageFailure", "TimeoutError", "RpcClientError"]);
const Uncertain = Schema.Literals(["TimeoutError", "RpcClientError"]);
const request = { request: RequestId };
const rename = { ...request, target: NoteId, revision: NoteRevision };

export const Message = UiSchema.TaggedEnum({
  ChangedCreate: { title: Schema.String },
  ChangedDraft: { title: Schema.String },
  Selected: { note: Note },
  DiscardedDraft: {},
  SubmittedCreate: {},
  SubmittedRename: {},
  RequestedRefresh: {},
  Created: { ...request, note: Note },
  CreateFailed: { ...request, error: Schema.Union([InvalidTitle, StorageFailure, Uncertain]) },
  Renamed: { ...rename, note: Note },
  RenameFailed: {
    ...rename,
    error: Schema.Union([InvalidTitle, NoteNotFound, RevisionConflict, StorageFailure, Uncertain]),
  },
  Refreshed: { ...request, notes: Schema.Array(Note) },
  RefreshFailed: { ...request, error: ReadFailure },
});

const NotesTag = Query.Tag("notes");

export class AllNotes extends Query.Service<AllNotes>()("notes/AllNotes", {
  args: {},
  success: Schema.Array(Note),
  error: ReadFailure,
  tags: [NotesTag],
  staleTime: "5 seconds",
}) {}

export class Create extends Command.Service<Create>()("notes/Create", {
  args: { ...request, title: Schema.String },
  success: Schema.Union([Message.cases.Created, Message.cases.CreateFailed]),
  invalidates: () => [NotesTag],
}) {}

export class Rename extends Command.Service<Rename>()("notes/Rename", {
  args: { ...request, note: RenameInput },
  success: Schema.Union([Message.cases.Renamed, Message.cases.RenameFailed]),
  invalidates: () => [NotesTag],
}) {}

export class Refresh extends Command.Service<Refresh>()("notes/Refresh", {
  args: request,
  success: Schema.Union([Message.cases.Refreshed, Message.cases.RefreshFailed]),
}) {}
