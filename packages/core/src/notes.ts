import { Effect } from "effect";
import { Caller, InvalidTitle, NotesStore } from "./contract.ts";

export const normalizeTitle = (title: string) => title.trim();
export const isValidTitle = (title: string) => title.length > 0 && title.length <= 120;

const titleValue = (input: string) => {
  const title = normalizeTitle(input);

  return isValidTitle(title)
    ? Effect.succeed(title)
    : Effect.fail(new InvalidTitle({ message: "Use a title between 1 and 120 characters." }));
};

export const listNotes = Effect.gen(function* () {
  const caller = yield* Caller;
  yield* Effect.annotateCurrentSpan("caller.source", caller.source);
  const store = yield* NotesStore;

  return yield* store.list;
}).pipe(Effect.withSpan("notes.list"));

export const createNote = (id: string, input: string) =>
  Effect.gen(function* () {
    const caller = yield* Caller;
    yield* Effect.annotateCurrentSpan("caller.source", caller.source);
    const title = yield* titleValue(input);
    const store = yield* NotesStore;

    return yield* store.create(id, title);
  }).pipe(Effect.withSpan("notes.create"));

export const renameNote = (id: string, revision: number, input: string) =>
  Effect.gen(function* () {
    const caller = yield* Caller;
    yield* Effect.annotateCurrentSpan("caller.source", caller.source);
    const title = yield* titleValue(input);
    const store = yield* NotesStore;

    return yield* store.rename(id, revision, title);
  }).pipe(Effect.withSpan("notes.rename"));
