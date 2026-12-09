import { Context, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { RpcClient, RpcSerialization } from "effect/rpc";
import type { RpcClientError } from "effect/rpc/RpcClientError";
import type { Note, NotesError } from "@stack/core/contract";
import { NotesRpc } from "@stack/core/protocol/rpc";

export class NotesClient extends Context.Service<
  NotesClient,
  {
    readonly list: Effect.Effect<ReadonlyArray<Note>, NotesError | RpcClientError>;
    readonly create: (title: string) => Effect.Effect<Note, NotesError | RpcClientError>;
    readonly rename: (note: Note) => Effect.Effect<Note, NotesError | RpcClientError>;
  }
>()("web/NotesClient") {}

export const notesHttpLayer = (url: string) =>
  Layer.effect(
    NotesClient,
    Effect.gen(function* () {
      const client = yield* RpcClient.make(NotesRpc);

      return NotesClient.of({
        list: client.ListNotes(),
        create: (title) => client.CreateNote({ title }),
        rename: (note) => client.RenameNote(note),
      });
    }),
  ).pipe(
    Layer.provide(
      RpcClient.layerProtocolHttp({ url }).pipe(
        Layer.provide(RpcSerialization.layerNdjson),
        Layer.provide(FetchHttpClient.layer),
      ),
    ),
  );
