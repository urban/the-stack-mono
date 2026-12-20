import { Schema } from "effect";
import type { Effect } from "effect";
import { expect, expectTypeOf, test } from "vitest";
import { Note, NoteId, NoteTitle, RenameInput } from "./contract.ts";
import type {
  NoteRevision,
  Caller,
  InvalidTitle,
  NoteNotFound,
  NotesStore,
  RevisionConflict,
  StorageFailure,
} from "./contract.ts";
import { createNote, listNotes, renameNote } from "./notes.ts";

test("public inputs, successes, failures and required services stay narrow", () => {
  type Services = Caller | NotesStore;
  expectTypeOf(listNotes).toEqualTypeOf<
    Effect.Effect<ReadonlyArray<Note>, StorageFailure, Services>
  >();
  expectTypeOf(createNote).toEqualTypeOf<
    (id: NoteId, input: string) => Effect.Effect<Note, InvalidTitle | StorageFailure, Services>
  >();
  expectTypeOf(renameNote).toEqualTypeOf<
    (
      id: NoteId,
      revision: NoteRevision,
      input: string,
    ) => Effect.Effect<
      Note,
      InvalidTitle | NoteNotFound | RevisionConflict | StorageFailure,
      Services
    >
  >();
  type StoreRename = Parameters<typeof NotesStore.Service.rename>;
  expectTypeOf<StoreRename>().toEqualTypeOf<[NoteId, NoteRevision, NoteTitle]>();
  expectTypeOf<string>().not.toExtend<StoreRename[2]>();
  type StoreCreate = Parameters<typeof NotesStore.Service.create>;
  expectTypeOf<string>().not.toExtend<NoteId>();
  expectTypeOf<number>().not.toExtend<NoteRevision>();
  expectTypeOf<string>().not.toExtend<StoreCreate[1]>();
  expectTypeOf<NoteTitle>().not.toExtend<StoreCreate[0]>();
  expectTypeOf<NoteId>().not.toExtend<StoreCreate[1]>();
});

test("decoding distinguishes editable drafts from accepted records without changing JSON", () => {
  const input = { id: "a", revision: 1, title: "  draft  " };
  expect(Schema.is(RenameInput)(input)).toBe(true);
  expect(Schema.is(Note)(input)).toBe(false);
  expect(Schema.is(NoteId)("")).toBe(false);
  expect(Schema.is(NoteId)("note-\ud800")).toBe(false);
  expect(Schema.is(NoteTitle)("lone\udfff")).toBe(false);
  for (const revision of [-1, 0, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    expect(Schema.is(RenameInput)({ ...input, revision })).toBe(false);
  }
  const record = { ...input, title: "draft" };
  expect(Schema.encodeSync(Note)(Schema.decodeSync(Note)(record))).toEqual(record);
});
