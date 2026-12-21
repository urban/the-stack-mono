import { Effect, Layer } from "effect";
import { Query } from "effect/ui";
import { NotesClient } from "./client.ts";
import { AllNotes, Create, Message, Refresh, Rename } from "./interaction.ts";

const notes = AllNotes.toLayer(
  Effect.gen(function* () {
    const client = yield* NotesClient;
    return () => client.list.pipe(Effect.mapError((error) => error._tag));
  }),
);

const create = Create.toLayer(
  Effect.gen(function* () {
    const client = yield* NotesClient;
    return ({ request, title }) =>
      client.create(title).pipe(
        Effect.match({
          onSuccess: (note) => Message.Created({ request, note }),
          onFailure: (error) =>
            Message.CreateFailed({
              request,
              error:
                error._tag === "RpcClientError" || error._tag === "TimeoutError"
                  ? error._tag
                  : error,
            }),
        }),
      );
  }),
);

const rename = Rename.toLayer(
  Effect.gen(function* () {
    const client = yield* NotesClient;
    return ({ request, note }) => {
      const identity = { request, target: note.id, revision: note.revision };
      return client.rename(note).pipe(
        Effect.match({
          onSuccess: (saved) => Message.Renamed({ ...identity, note: saved }),
          onFailure: (error) =>
            Message.RenameFailed({
              ...identity,
              error:
                error._tag === "RpcClientError" || error._tag === "TimeoutError"
                  ? error._tag
                  : error,
            }),
        }),
      );
    };
  }),
);

const refresh = Refresh.toLayer(
  Effect.gen(function* () {
    const query = yield* AllNotes;
    return ({ request }) =>
      AllNotes.invalidate().pipe(
        Effect.andThen(AllNotes.get({}).pipe(Effect.provideService(AllNotes, query))),
        Effect.match({
          onSuccess: (items) => Message.Refreshed({ request, notes: items }),
          onFailure: (error) => Message.RefreshFailed({ request, error }),
        }),
      );
  }),
);

export const AppLayers = Layer.mergeAll(create, rename, refresh, Query.layer()).pipe(
  Layer.provideMerge(notes),
);
