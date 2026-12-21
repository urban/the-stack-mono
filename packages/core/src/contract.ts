import { Context, Schema } from "effect";
import type { Effect } from "effect";

// SQLite replaces unpaired UTF-16 surrogates. Accepted IDs and titles must
// round-trip unchanged through every store and the approval workflow.
const exactText = Schema.makeFilter((value: string) => value.isWellFormed());
export const NoteId = Schema.NonEmptyString.check(exactText).pipe(Schema.brand("NoteId"));
export type NoteId = typeof NoteId.Type;
export const NoteRevision = Schema.Int.check(Schema.isGreaterThan(0)).pipe(
  Schema.brand("NoteRevision"),
);
export type NoteRevision = typeof NoteRevision.Type;
export const NoteTitle = Schema.String.check(
  exactText,
  Schema.isTrimmed(),
  Schema.isBetweenLength(1, 120),
).pipe(Schema.brand("NoteTitle"));
export type NoteTitle = typeof NoteTitle.Type;

// A draft may be invalid. Only a successfully validated title belongs in a Note.
export const RenameInput = Schema.Struct({
  id: NoteId,
  revision: NoteRevision,
  title: Schema.String,
});
export type RenameInput = typeof RenameInput.Type;
export const Note = Schema.Struct({ id: NoteId, revision: NoteRevision, title: NoteTitle });

export type Note = typeof Note.Type;

export class InvalidTitle extends Schema.TaggedError<
  InvalidTitle,
  { readonly brand: unique symbol }
>()("InvalidTitle", {
  message: Schema.String,
}) {}

export class NoteNotFound extends Schema.TaggedError<
  NoteNotFound,
  { readonly brand: unique symbol }
>()("NoteNotFound", {
  id: NoteId,
}) {}

export class RevisionConflict extends Schema.TaggedError<
  RevisionConflict,
  { readonly brand: unique symbol }
>()("RevisionConflict", {
  current: Note,
}) {}

export class StorageFailure extends Schema.TaggedError<
  StorageFailure,
  { readonly brand: unique symbol }
>()("StorageFailure", {
  message: Schema.String,
}) {}

export class Caller extends Context.Service<
  Caller,
  { readonly source: "web" | "cli" | "test" | "review" }
>()("@repo/core/Caller") {}

// Accepted writes commit one revision and one history entry together.
// On conflict return the current note and leave both tables untouched.
export class NotesStore extends Context.Service<
  NotesStore,
  {
    readonly list: Effect.Effect<ReadonlyArray<Note>, StorageFailure>;
    readonly create: (id: NoteId, title: NoteTitle) => Effect.Effect<Note, StorageFailure>;
    readonly rename: (
      id: NoteId,
      revision: NoteRevision,
      title: NoteTitle,
    ) => Effect.Effect<Note, StorageFailure | NoteNotFound | RevisionConflict>;
  }
>()("@repo/core/NotesStore") {}

/** Shared by CLI and RPC. An unacknowledged write must be reconciled before repetition. */
export interface NotesOperations {
  readonly listNotes: Effect.Effect<ReadonlyArray<Note>, StorageFailure, Caller | NotesStore>;
  /** Trim and validate before writing. Create at revision one with a fresh ID. */
  readonly createNote: (
    id: NoteId,
    input: string,
  ) => Effect.Effect<Note, InvalidTitle | StorageFailure, Caller | NotesStore>;
  /** Check the supplied revision atomically and return the next revision on acceptance. */
  readonly renameNote: (
    id: NoteId,
    revision: NoteRevision,
    input: string,
  ) => Effect.Effect<
    Note,
    InvalidTitle | NoteNotFound | RevisionConflict | StorageFailure,
    Caller | NotesStore
  >;
}
