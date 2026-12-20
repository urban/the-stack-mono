// Standalone adapter example. No external network, Notes database or live fallback.
import {
  ByteSize,
  Data,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Schedule,
  Schema,
  Scope,
  Stream,
} from "effect";
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";
import { expect, it } from "@effect/vitest";

const ExportStatus = Schema.Struct({ status: Schema.Literals(["queued", "encoding", "ready"]) });
const decode = Schema.decodeUnknownEffect(ExportStatus);

class BodyTooLarge extends Data.TaggedError("BodyTooLarge") {}

const readJson = (response: HttpClientResponse.HttpClientResponse) =>
  response.stream.pipe(
    Stream.limitBytes<HttpClientError.HttpClientError | BodyTooLarge, never>(
      ByteSize.kibibytes(4),
      () => Stream.fail(new BodyTooLarge()),
    ),
    Stream.decodeText(),
    Stream.mkString,
    Effect.flatMap(Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown))),
    Effect.catchTag("SchemaError", () =>
      Effect.fail(
        new HttpClientError.HttpClientError({
          reason: new HttpClientError.DecodeError({ request: response.request, response }),
        }),
      ),
    ),
  );

const lookup = Effect.fn("export.lookup")(
  function* (path: string) {
    const client = yield* HttpClient.HttpClient;
    const response = yield* reads(client).get(path);
    const body = yield* readJson(response);
    return (yield* decode(body)).status;
  },
  Effect.scoped,
  Effect.timeout("5 seconds"),
  Effect.catchIf(
    (e) => e._tag === "HttpClientError" && e.response?.status === 404,
    () => Effect.succeed("missing" as const),
  ),
  Effect.catchTag("SchemaError", () => Effect.succeed("invalid" as const)),
);

const reads = (client: HttpClient.HttpClient) =>
  client.pipe(
    HttpClient.withScope,
    HttpClient.filterStatusOk,
    // Release a rejected response before backoff. The lookup keeps an accepted body open.
    HttpClient.transformResponse((send) =>
      Effect.gen(function* () {
        const attempt = yield* Scope.fork(yield* Effect.scope);
        return yield* send.pipe(
          Scope.provide(attempt),
          Effect.onError((cause) => Scope.close(attempt, Exit.failCause(cause))),
        );
      }),
    ),
    HttpClient.retryTransient({ times: 2, schedule: Schedule.exponential("100 millis") }),
  );

// The synthetic transport holds a text response open until its request is aborted.
const streamingError = (
  signal: AbortSignal,
  status: number,
  released: () => void,
  headers: Record<string, string> = {},
) =>
  new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("not JSON"));
        signal.addEventListener(
          "abort",
          () => {
            controller.close();
            released();
          },
          { once: true },
        );
      },
    }),
    { status, headers },
  );

it.effect("a batch keeps expected item failures in order and propagates a malformed body", () =>
  Effect.gen(function* () {
    const calls: Array<string> = [];
    let missingReleased = false;
    const client = HttpClient.make((request, url, signal) =>
      Effect.sync(() => {
        calls.push(url.pathname);
        const response =
          url.pathname === "/gone"
            ? streamingError(signal, 404, () => {
                missingReleased = true;
              })
            : url.pathname === "/invalid"
              ? Response.json({ status: null })
              : url.pathname === "/broken"
                ? new Response("{")
                : Response.json({ status: "encoding" });
        return HttpClientResponse.fromWeb(request, response);
      }),
    );
    const batch = Effect.forEach(
      ["current", "gone", "invalid"],
      (id) => lookup("https://export.invalid/" + id),
      { concurrency: 2 },
    );
    expect(calls).toEqual([]);
    expect(yield* Effect.provideService(batch, HttpClient.HttpClient, client)).toEqual([
      "encoding",
      "missing",
      "invalid",
    ]);
    expect(missingReleased).toBe(true);
    const broken = yield* lookup("https://export.invalid/broken").pipe(
      Effect.provideService(HttpClient.HttpClient, client),
      Effect.flip,
    );
    expect(broken._tag).toBe("HttpClientError");
    expect(calls).toHaveLength(4);
  }),
);

const busyLookup = Effect.fnUntraced(function* (headers: Record<string, string> = {}) {
  const started = yield* Deferred.make<void>();
  let calls = 0;
  let released = 0;
  const client = HttpClient.make((request, _url, signal) =>
    Effect.gen(function* () {
      calls++;
      yield* Deferred.succeed(started, undefined);
      return HttpClientResponse.fromWeb(
        request,
        streamingError(
          signal,
          503,
          () => {
            released++;
          },
          headers,
        ),
      );
    }),
  );
  const task = lookup("https://export.invalid/busy").pipe(
    Effect.provideService(HttpClient.HttpClient, client),
    Effect.flip,
  );
  return { task, started: Deferred.await(started), calls: () => calls, released: () => released };
});

it.effect("a 503 starts fresh attempts after 100 and 200 ms, all within one deadline", () =>
  Effect.gen(function* () {
    const { task, started, calls, released } = yield* busyLookup();
    expect(calls()).toBe(0);
    const fiber = yield* Effect.forkChild(task);
    yield* started;
    yield* TestClock.adjust(99);
    expect(calls()).toBe(1);
    expect(released()).toBe(1);
    yield* TestClock.adjust(1);
    expect(calls()).toBe(2);
    expect(released()).toBe(2);
    yield* TestClock.adjust(200);
    expect((yield* Fiber.join(fiber))._tag).toBe("HttpClientError");
    expect(calls()).toBe(3);
    expect(released()).toBe(3);
  }),
);

it.effect("the lookup budget expires before a long Retry-After can resend", () =>
  Effect.gen(function* () {
    const { task, started, calls } = yield* busyLookup({ "Retry-After": "30" });
    const fiber = yield* Effect.forkChild(task);
    yield* started;
    yield* TestClock.adjust("5 seconds");
    expect((yield* Fiber.join(fiber))._tag).toBe("TimeoutError");
    yield* TestClock.adjust("30 seconds");
    expect(calls()).toBe(1);
  }),
);

it.effect("an oversized response stops before JSON acceptance", () =>
  Effect.gen(function* () {
    const response = Response.json({ status: "ready", padding: "😀".repeat(1024) });
    const client = HttpClient.make((request) =>
      Effect.succeed(HttpClientResponse.fromWeb(request, response)),
    );
    const error = yield* lookup("https://export.invalid/large").pipe(
      Effect.provideService(HttpClient.HttpClient, client),
      Effect.flip,
    );
    expect(error._tag).toBe("BodyTooLarge");
  }),
);

it.effect("the deadline cancels an unfinished response body after headers", () =>
  Effect.gen(function* () {
    const reading = Promise.withResolvers<void>();
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>(
      {
        pull: () => reading.resolve(),
        cancel: () => {
          cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
    const client = HttpClient.make((request) =>
      Effect.succeed(HttpClientResponse.fromWeb(request, new Response(body))),
    );
    const fiber = yield* lookup("https://export.invalid/stalled").pipe(
      Effect.provideService(HttpClient.HttpClient, client),
      Effect.flip,
      Effect.forkChild,
    );
    yield* Effect.promise(() => reading.promise);
    yield* TestClock.adjust("5 seconds");
    expect((yield* Fiber.join(fiber))._tag).toBe("TimeoutError");
    expect(cancelled).toBe(true);
  }),
);

it.effect("interrupting backoff cancels the pending retry", () =>
  Effect.gen(function* () {
    const { task, started, calls } = yield* busyLookup();
    const fiber = yield* Effect.forkChild(task);
    yield* started;
    yield* TestClock.adjust(99);
    yield* Fiber.interrupt(fiber);
    yield* TestClock.adjust("5 seconds");
    expect(calls()).toBe(1);
  }),
);

class Busy extends Data.TaggedError("Busy") {}
class Forbidden extends Data.TaggedError("Forbidden") {}

it.effect("only exhausted Busy attempts may reach the backup", () =>
  Effect.gen(function* () {
    for (const [responses, result, primaryCalls, backupCalls] of [
      [["Busy", "Busy", "ok"], "primary", 3, 0],
      [["Busy", "Busy", "Busy"], "backup", 3, 1],
      [["Forbidden"], "Forbidden", 1, 0],
      [["Busy", "Forbidden"], "Forbidden", 2, 0],
    ] as const) {
      let calls = 0;
      let backups = 0;
      const primary = Effect.gen(function* () {
        const response = responses[calls++];
        if (response === "Busy") {
          return yield* new Busy();
        }
        if (response === "Forbidden") {
          return yield* new Forbidden();
        }
        return "primary";
      });
      const backup = Effect.sync(() => {
        backups++;
        return "backup";
      });
      const lookupWithFallback = primary.pipe(
        Effect.retry({ times: 2, while: (error) => error._tag === "Busy" }),
        Effect.catchTag("Busy", () => backup),
      );
      const observed = yield* Effect.match(lookupWithFallback, {
        onFailure: (error) => error._tag,
        onSuccess: (source) => source,
      });
      expect([observed, calls, backups]).toEqual([result, primaryCalls, backupCalls]);
    }
  }),
);
