import { Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";
import { InvalidTitle, Note, NoteNotFound, RevisionConflict, StorageFailure } from "../contract.ts";

export const NotesRpc = RpcGroup.make(
  Rpc.make("ListNotes", { success: Schema.Array(Note), error: StorageFailure }),
  Rpc.make("CreateNote", {
    payload: { title: Schema.String },
    success: Note,
    error: Schema.Union([InvalidTitle, StorageFailure]),
  }),
  Rpc.make("RenameNote", {
    payload: { id: Schema.String, revision: Schema.Number, title: Schema.String },
    success: Note,
    error: Schema.Union([InvalidTitle, NoteNotFound, RevisionConflict, StorageFailure]),
  }),
);
