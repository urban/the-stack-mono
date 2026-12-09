import { Arbitrary, Effect, Exit, Schema } from "effect";
import { expect, it } from "@effect/vitest";
import { createNote, isValidTitle, listNotes, normalizeTitle, renameNote } from "./notes.ts";
import { notesTestLayer } from "./testing.ts";

it.effect("shared operations trim titles, preserve conflicts, and reject invalid input", () =>
  Effect.gen(function* () {
    const first = yield* createNote("a", "  First  ");
    expect(first.title).toBe("First");
    yield* renameNote("a", 1, "Changed");
    const conflict = yield* Effect.exit(renameNote("a", 1, "Stale"));
    expect(Exit.isFailure(conflict)).toBe(true);
    expect((yield* listNotes)[0]?.title).toBe("Changed");
    expect(Exit.isFailure(yield* Effect.exit(createNote("bad", "   ")))).toBe(true);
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
