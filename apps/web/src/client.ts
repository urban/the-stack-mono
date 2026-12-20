import { Context, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { RpcClient, RpcSerialization } from "effect/rpc";
import type { RpcClientError } from "effect/rpc/RpcClientError";
import type { RenameInput } from "@repo/core/contract";
import { NotesRpc } from "@repo/core/protocol/rpc";

const makeNotesClient = (client: RpcClient.FromGroup<typeof NotesRpc, RpcClientError>) =>
  ({
    list: client.ListNotes(),
    create: (title: string) => client.CreateNote({ title }),
    rename: (note: RenameInput) => client.RenameNote(note),
  }) as const;

export class NotesClient extends Context.Service<NotesClient, ReturnType<typeof makeNotesClient>>()(
  "web/NotesClient",
) {}

export const notesHttpLayer = (url: string) =>
  Layer.effect(NotesClient, Effect.map(RpcClient.make(NotesRpc), makeNotesClient)).pipe(
    Layer.provide(
      RpcClient.layerProtocolHttp({ url }).pipe(
        Layer.provide(RpcSerialization.layerNdjson),
        Layer.provide(FetchHttpClient.layer),
      ),
    ),
  );
