import { Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";
import { Note, NotesError } from "../contract.ts";

export const NotesRpc = RpcGroup.make(
  Rpc.make("ListNotes", { success: Schema.Array(Note), error: NotesError }),
  Rpc.make("CreateNote", { payload: { title: Schema.String }, success: Note, error: NotesError }),
  Rpc.make("RenameNote", {
    payload: { id: Schema.String, revision: Schema.Number, title: Schema.String },
    success: Note,
    error: NotesError,
  }),
);
