import { Effect, Schema } from "effect";
import { Caller, InvalidTitle, NotesStore, NoteTitle } from "./contract.ts";
import type { NotesOperations } from "./contract.ts";

export const normalizeTitle = (title: string) => title.trim();
export const isValidTitle = Schema.is(NoteTitle);
export const invalidTitleMessage = (title: string) =>
  title.isWellFormed()
    ? "Use a title between 1 and 120 characters."
    : "Use a title with valid Unicode text.";

const titleValue = (input: string) => {
  const title = normalizeTitle(input);

  return isValidTitle(title)
    ? Effect.succeed(title)
    : Effect.fail(new InvalidTitle({ message: invalidTitleMessage(title) }));
};

export const listNotes: NotesOperations["listNotes"] = Effect.gen(function* () {
  const caller = yield* Caller;
  yield* Effect.annotateCurrentSpan("caller.source", caller.source);
  const store = yield* NotesStore;

  return yield* store.list;
}).pipe(Effect.withSpan("notes.list"));

export const createNote: NotesOperations["createNote"] = Effect.fn("notes.create")(
  function* (id, input) {
    const caller = yield* Caller;
    yield* Effect.annotateCurrentSpan("caller.source", caller.source);
    const title = yield* titleValue(input);
    const store = yield* NotesStore;

    return yield* store.create(id, title);
  },
);

export const renameNote: NotesOperations["renameNote"] = Effect.fn("notes.rename")(
  function* (id, revision, input) {
    const caller = yield* Caller;
    yield* Effect.annotateCurrentSpan("caller.source", caller.source);
    const title = yield* titleValue(input);
    const store = yield* NotesStore;

    return yield* store.rename(id, revision, title);
  },
);
