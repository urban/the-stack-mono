// Standalone adapter example. No external network, Notes database or live fallback.
import { Data, Deferred, Effect, Fiber, Schedule, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";
import { expect, it } from "@effect/vitest";

const ExportStatus = Schema.Struct({ status: Schema.Literals(["queued", "encoding", "ready"]) });
const decode = Schema.decodeUnknownEffect(ExportStatus);

const lookup = Effect.fn("export.lookup")(
  function* (path: string) {
    const client = yield* HttpClient.HttpClient;
    const response = yield* client.get(path);
    const body = yield* response.json;
    return (yield* decode(body)).status;
  },
  Effect.timeout("5 seconds"),
  Effect.catchIf(
    (e) => e._tag === "HttpClientError" && e.response?.status === 404,
    () => Effect.succeed("missing" as const),
  ),
  Effect.catchTag("SchemaError", () => Effect.succeed("invalid" as const)),
);

const reads = (client: HttpClient.HttpClient) =>
  client.pipe(
    HttpClient.filterStatusOk,
    HttpClient.retryTransient({ times: 2, schedule: Schedule.exponential("100 millis") }),
  );

it.effect("a batch keeps expected item failures in order and propagates a malformed body", () =>
  Effect.gen(function* () {
    const calls: Array<string> = [];
    const client = reads(
      HttpClient.make((request, url) =>
        Effect.sync(() => {
          calls.push(url.pathname);
          const response =
            url.pathname === "/gone"
              ? new Response("gone", { status: 404 })
              : url.pathname === "/invalid"
                ? Response.json({ status: null })
                : url.pathname === "/broken"
                  ? new Response("{")
                  : Response.json({ status: "encoding" });
          return HttpClientResponse.fromWeb(request, response);
        }),
      ),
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
    const broken = yield* lookup("https://export.invalid/broken").pipe(
      Effect.provideService(HttpClient.HttpClient, client),
      Effect.flip,
    );
    expect(broken._tag).toBe("HttpClientError");
    expect(calls).toHaveLength(4);
  }),
);

it.effect("a 503 starts fresh attempts after 100 and 200 ms, all within one deadline", () =>
  Effect.gen(function* () {
    const started = yield* Deferred.make<void>();
    let calls = 0;
    const client = reads(
      HttpClient.make((request) =>
        Effect.gen(function* () {
          calls++;
          yield* Deferred.succeed(started, undefined);
          return HttpClientResponse.fromWeb(request, new Response("busy", { status: 503 }));
        }),
      ),
    );
    const task = lookup("https://export.invalid/busy").pipe(
      Effect.provideService(HttpClient.HttpClient, client),
      Effect.flip,
    );
    expect(calls).toBe(0);
    const fiber = yield* Effect.forkChild(task);
    yield* Deferred.await(started);
    yield* TestClock.adjust(99);
    expect(calls).toBe(1);
    yield* TestClock.adjust(1);
    expect(calls).toBe(2);
    yield* TestClock.adjust(200);
    expect((yield* Fiber.join(fiber))._tag).toBe("HttpClientError");
    expect(calls).toBe(3);
  }),
);

it.effect("the lookup budget expires before a long Retry-After can resend", () =>
  Effect.gen(function* () {
    const started = yield* Deferred.make<void>();
    let calls = 0;
    const client = reads(
      HttpClient.make((request) =>
        Effect.gen(function* () {
          calls++;
          yield* Deferred.succeed(started, undefined);
          return HttpClientResponse.fromWeb(
            request,
            new Response("busy", { status: 503, headers: { "Retry-After": "30" } }),
          );
        }),
      ),
    );
    const fiber = yield* lookup("https://export.invalid/busy").pipe(
      Effect.provideService(HttpClient.HttpClient, client),
      Effect.flip,
      Effect.forkChild,
    );
    yield* Deferred.await(started);
    yield* TestClock.adjust("5 seconds");
    expect((yield* Fiber.join(fiber))._tag).toBe("TimeoutError");
    yield* TestClock.adjust("30 seconds");
    expect(calls).toBe(1);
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
