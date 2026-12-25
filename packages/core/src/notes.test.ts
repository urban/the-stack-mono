import { NoteId } from "./contract.ts";
import { Arbitrary, Effect, Schema } from "effect";
import { expect, it, layer } from "@effect/vitest";
import { createNote, listNotes, normalizeTitle, renameNote } from "./notes.ts";
import { notesTestLayer } from "./testing.ts";

layer(notesTestLayer(), { buildPerTest: true })((it) => {
  // 120 UTF-16 units, including a newline and a two-unit emoji.
  const title = "a\nb" + "x".repeat(115) + "😀";

  it.effect("shared operations trim titles and preserve the last accepted revision", () =>
    Effect.gen(function* () {
      const first = yield* createNote(NoteId.make("a"), "  A  ");
      expect(first.title).toBe("A");
      const renamed = yield* renameNote(first.id, first.revision, " " + title + " ");
      expect((yield* Effect.flip(renameNote(renamed.id, renamed.revision, title + "x")))._tag).toBe(
        "InvalidTitle",
      );
      const conflict = yield* Effect.flip(renameNote(first.id, first.revision, "Stale"));
      expect(conflict._tag).toBe("RevisionConflict");
      expect(yield* listNotes).toEqual([{ id: "a", title, revision: 2 }]);
    }),
  );

  it.effect("rejected creates leave the store empty", () =>
    Effect.gen(function* () {
      expect((yield* Effect.flip(createNote(NoteId.make("bad"), "   ")))._tag).toBe("InvalidTitle");
      expect((yield* Effect.flip(createNote(NoteId.make("long"), title + "x")))._tag).toBe(
        "InvalidTitle",
      );
      expect(yield* listNotes).toEqual([]);
    }),
  );
});

it.effect("title normalization trims only outer whitespace and is idempotent", () =>
  Effect.gen(function* () {
    const result = yield* Arbitrary.checkEffect(Arbitrary.schema(Schema.String), (text) => {
      const title = `A${text}Z`;
      const normalized = normalizeTitle(text);
      return (
        normalizeTitle(` \t${title}\n `) === title && normalizeTitle(normalized) === normalized
      );
    });
    expect(result).toMatchObject({ _tag: "Passed" });
  }),
);
