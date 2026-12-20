import { NodeHttpServer } from "@effect/platform-node";
import { ByteSize, Effect, Layer } from "effect";
import { HttpIncomingMessage, HttpRouter, HttpServerResponse } from "effect/http";
import { RpcSerialization, RpcServer } from "effect/rpc";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { createNote, listNotes, renameNote } from "@repo/core";
import { NoteId } from "@repo/core/contract";
import { NotesRpc } from "@repo/core/protocol/rpc";
import { localServices, StartupFailure } from "@repo/host";
import { configuredPort, invalidPort } from "@repo/host/port";
import manifest from "../package.json" with { type: "json" };

const Handlers = NotesRpc.toLayer({
  ListNotes: () => listNotes,
  CreateNote: (payload) =>
    Effect.suspend(() => createNote(NoteId.make(randomUUID()), payload.title)),
  RenameNote: (payload) => renameNote(payload.id, payload.revision, payload.title),
});

const RpcRoutes = RpcServer.layerHttp({
  group: NotesRpc,
  path: "/rpc",
  protocol: "http",
  concurrency: 8,
}).pipe(Layer.provide(Handlers), Layer.provide(RpcSerialization.layerNdjson));

const Health = HttpRouter.add("GET", "/health", Effect.succeed(HttpServerResponse.text("ready")));

export const serverLayer = (env: NodeJS.ProcessEnv) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const port = yield* Effect.fromOption(configuredPort(env.NOTES_PORT)).pipe(
        Effect.mapError(() => new StartupFailure({ message: invalidPort })),
      );

      return HttpRouter.serve(Layer.merge(RpcRoutes, Health), {
        middleware: (http) =>
          Effect.provideService(http, HttpIncomingMessage.MaxBodySize, ByteSize.kibibytes(64)),
      }).pipe(
        Layer.provide(
          NodeHttpServer.layer(createServer, {
            host: "127.0.0.1",
            port,
            gracefulShutdownTimeout: "2 seconds",
          }),
        ),
        Layer.provide(localServices("web", manifest.version, env)),
      );
    }),
  );
