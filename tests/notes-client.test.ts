import { Context, Effect, Fiber, Layer, Predicate } from "effect";
import { FetchHttpClient } from "effect/http";
import { TestClock } from "effect/testing";
import { once } from "node:events";
import { createServer } from "node:http";
import { expect, it } from "@effect/vitest";
import { NotesClient } from "../apps/web/src/client.ts";
import { notesHttpLayer } from "../apps/web/src/http.ts";

it.effect(
  "the browser deadline cancels an unfinished RPC response body without replaying the write",
  () =>
    Effect.gen(function* () {
      const headers = Promise.withResolvers<void>();
      const disconnected = Promise.withResolvers<void>();
      let requests = 0;
      const server = createServer((request, response) => {
        requests++;
        request.resume();
        response.on("close", () => disconnected.resolve());
        response.writeHead(200, { "content-type": "application/ndjson" });
        response.write("{");
      });
      server.listen(0, "127.0.0.1");
      yield* Effect.addFinalizer(() =>
        Effect.promise(async () => {
          server.closeAllConnections();
          await server[Symbol.asyncDispose]();
        }),
      );
      yield* Effect.promise(() => once(server, "listening"));
      const address = server.address();
      if (!address || Predicate.isString(address)) {
        throw new Error("Missing loopback port");
      }
      const observeHeaders: typeof fetch = async (input, init) => {
        const response = await fetch(input, init);
        headers.resolve();
        return response;
      };

      const transport = notesHttpLayer(`http://127.0.0.1:${address.port}/rpc`).pipe(
        Layer.provide(Layer.succeed(FetchHttpClient.Fetch, observeHeaders)),
      );
      const notes = Context.get(yield* Layer.build(transport), NotesClient);
      const write = yield* notes.create("Pending").pipe(Effect.flip, Effect.forkChild);
      yield* Effect.promise(() => headers.promise);
      yield* TestClock.adjust("5 seconds");
      expect((yield* Fiber.join(write))._tag).toBe("TimeoutError");
      yield* Effect.promise(() => disconnected.promise);
      expect(requests).toBe(1);
    }),
  // Vitest uses wall time even while the client clock is stopped.
  3000,
);
