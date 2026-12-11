import { Context, Schema } from "effect";
import type { Effect } from "effect";

export const Note = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  revision: Schema.Number,
});

export type Note = typeof Note.Type;

export class InvalidTitle extends Schema.TaggedError<InvalidTitle>()("InvalidTitle", {
  message: Schema.String,
}) {}

export class NoteNotFound extends Schema.TaggedError<NoteNotFound>()("NoteNotFound", {
  id: Schema.String,
}) {}

export class RevisionConflict extends Schema.TaggedError<RevisionConflict>()("RevisionConflict", {
  current: Note,
}) {}

export class StorageFailure extends Schema.TaggedError<StorageFailure>()("StorageFailure", {
  message: Schema.String,
}) {}

export const NotesError = Schema.Union([
  InvalidTitle,
  NoteNotFound,
  RevisionConflict,
  StorageFailure,
]);

export type NotesError = typeof NotesError.Type;

export class Caller extends Context.Service<Caller, { readonly source: "web" | "cli" | "test" }>()(
  "@stack/core/Caller",
) {}

export class NotesStore extends Context.Service<
  NotesStore,
  {
    readonly list: Effect.Effect<ReadonlyArray<Note>, StorageFailure>;
    readonly create: (id: string, title: string) => Effect.Effect<Note, StorageFailure>;
    readonly rename: (
      id: string,
      revision: number,
      title: string,
    ) => Effect.Effect<Note, StorageFailure | NoteNotFound | RevisionConflict>;
  }
>()("@stack/core/NotesStore") {}
