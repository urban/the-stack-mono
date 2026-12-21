import { Effect, Fiber, Predicate } from "effect";
import { FetchHttpClient } from "effect/http";
import { TestClock } from "effect/testing";
import { once } from "node:events";
import { createServer } from "node:http";
import { expect, test } from "vitest";
import { NotesClient } from "../apps/web/src/client.ts";
import { notesHttpLayer } from "../apps/web/src/http.ts";

test("the browser deadline cancels an unfinished RPC response body without replaying the write", async () => {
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
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || Predicate.isString(address)) {
      throw new Error("Missing loopback port");
    }
    const observeHeaders: typeof fetch = async (input, init) => {
      const response = await fetch(input, init);
      headers.resolve();
      return response;
    };

    await Effect.gen(function* () {
      const notes = yield* NotesClient;
      const write = yield* notes.create("Pending").pipe(Effect.flip, Effect.forkChild);
      yield* Effect.promise(() => headers.promise);
      yield* TestClock.adjust("5 seconds");
      expect((yield* Fiber.join(write))._tag).toBe("TimeoutError");
      yield* Effect.promise(() => disconnected.promise);
      expect(requests).toBe(1);
    }).pipe(
      Effect.provide(notesHttpLayer(`http://127.0.0.1:${address.port}/rpc`)),
      Effect.provideService(FetchHttpClient.Fetch, observeHeaders),
      Effect.provide(TestClock.layer()),
      Effect.timeout("3 seconds"),
      Effect.scoped,
      Effect.runPromise,
    );
  } finally {
    server.closeAllConnections();
    await server[Symbol.asyncDispose]();
  }
});
