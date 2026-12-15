import { Arbitrary, Effect, Schema } from "effect";
import { expect, it } from "@effect/vitest";
import { createNote, isValidTitle, listNotes, normalizeTitle, renameNote } from "./notes.ts";
import { notesTestLayer } from "./testing.ts";

it.effect("shared operations trim titles, preserve conflicts, and reject invalid input", () =>
  Effect.gen(function* () {
    const first = yield* createNote("a", "  A  ");
    expect(first.title).toBe("A");
    // 120 UTF-16 units, including a newline and a two-unit emoji.
    const title = "a\nb" + "x".repeat(115) + "😀";
    yield* renameNote("a", 1, " " + title + " ");
    expect((yield* Effect.flip(renameNote("a", 2, title + "x")))._tag).toBe("InvalidTitle");
    const conflict = yield* Effect.flip(renameNote("a", 1, "Stale"));
    expect(conflict._tag).toBe("RevisionConflict");
    expect(yield* listNotes).toEqual([{ id: "a", title, revision: 2 }]);
    expect((yield* Effect.flip(createNote("bad", "   ")))._tag).toBe("InvalidTitle");
    expect((yield* Effect.flip(createNote("long", title + "x")))._tag).toBe("InvalidTitle");
  }).pipe(Effect.provide(notesTestLayer())),
);

it.effect("title normalization is idempotent for schema-generated strings", () =>
  Effect.gen(function* () {
    const result = yield* Arbitrary.checkEffect(
      Arbitrary.schema(Schema.String),
      (title) => normalizeTitle(normalizeTitle(title)) === normalizeTitle(title),
    );

    expect(result._tag).toBe("Passed");
    expect(isValidTitle("x".repeat(121))).toBe(false);
  }),
);
