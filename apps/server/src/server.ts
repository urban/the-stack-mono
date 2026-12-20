import { NodeHttpServer } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";
import { RpcSerialization, RpcServer } from "effect/rpc";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { createNote, listNotes, renameNote } from "@repo/core";
import { NoteId } from "@repo/core/contract";
import { NotesRpc } from "@repo/core/protocol/rpc";
import { localServices } from "@repo/host";
import manifest from "../package.json" with { type: "json" };

const Handlers = NotesRpc.toLayer({
  ListNotes: () => listNotes,
  CreateNote: (payload) =>
    Effect.suspend(() => createNote(NoteId.make(randomUUID()), payload.title)),
  RenameNote: (payload) => renameNote(payload.id, payload.revision, payload.title),
});

const RpcRoutes = RpcServer.layerHttp({ group: NotesRpc, path: "/rpc", protocol: "http" }).pipe(
  Layer.provide(Handlers),
  Layer.provide(RpcSerialization.layerNdjson),
);

const Health = HttpRouter.add("GET", "/health", Effect.succeed(HttpServerResponse.text("ready")));

export const serverLayer = (databasePath: string, port: number, telemetryUrl: string) =>
  HttpRouter.serve(Layer.merge(RpcRoutes, Health)).pipe(
    Layer.provide(localServices("web", manifest.version, { databasePath, telemetryUrl })),
    Layer.provide(
      NodeHttpServer.layer(createServer, {
        host: "127.0.0.1",
        port,
        gracefulShutdownTimeout: "2 seconds",
      }),
    ),
  );
