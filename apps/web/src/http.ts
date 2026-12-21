import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { RpcClient, RpcSerialization } from "effect/rpc";
import { NotesRpc } from "@repo/core/protocol/rpc";
import { NotesClient } from "./client.ts";

// Bound the whole call through the decoded RPC exit, including a stalled response body.
const singleAttempt = <A, E>(call: Effect.Effect<A, E>) =>
  call.pipe(
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
    Effect.timeout("5 seconds"),
  );

export const notesHttpLayer = (url: string) =>
  Layer.effect(
    NotesClient,
    Effect.gen(function* () {
      const client = yield* RpcClient.make(NotesRpc);
      return NotesClient.of({
        list: client.ListNotes().pipe(singleAttempt),
        create: (title) => client.CreateNote({ title }).pipe(singleAttempt),
        rename: (note) => client.RenameNote(note).pipe(singleAttempt),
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
