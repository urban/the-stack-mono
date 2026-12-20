import { Effect, Layer } from "effect";
import {
  Caller,
  NoteNotFound,
  NoteRevision,
  NotesStore,
  RevisionConflict,
  StorageFailure,
} from "./contract.ts";
import type { Note } from "./contract.ts";

export const notesTestLayer = (initial: ReadonlyArray<Note> = []) =>
  Layer.suspend(() => {
    const notes = new Map(initial.map((note) => [note.id, note]));

    return Layer.merge(
      Layer.succeed(Caller, { source: "test" }),
      Layer.succeed(
        NotesStore,
        NotesStore.of({
          list: Effect.sync(() => Array.from(notes.values())),
          create: (id, title) =>
            Effect.suspend(() => {
              if (notes.has(id)) {
                return Effect.fail(new StorageFailure({ message: "Identity already exists." }));
              }
              const note = { id, title, revision: NoteRevision.make(1) };
              notes.set(id, note);

              return Effect.succeed(note);
            }),
          rename: (id, revision, title) =>
            Effect.gen(function* () {
              const current = notes.get(id);

              if (!current) {
                return yield* new NoteNotFound({ id });
              }

              if (current.revision !== revision) {
                return yield* new RevisionConflict({ current });
              }
              const next = yield* NoteRevision.makeEffect(revision + 1).pipe(
                Effect.mapError(() => new StorageFailure({ message: "Revision limit reached." })),
              );
              const note = { id, title, revision: next };
              notes.set(id, note);

              return note;
            }),
        }),
      ),
    );
  });
