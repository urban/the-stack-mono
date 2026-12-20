import { Effect, Layer, ManagedRuntime, Predicate } from "effect";
import type { Cause } from "effect";
import { FetchHttpClient } from "effect/http";
import { RpcClient, RpcSerialization } from "effect/rpc";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { expect, expectTypeOf, test } from "vitest";
import type { RpcClientError } from "effect/rpc/RpcClientError";
import type {
  InvalidTitle,
  NoteNotFound,
  RevisionConflict,
  StorageFailure,
} from "@repo/core/contract";
import type { NotesClient } from "../apps/web/src/client.ts";
import { NoteId, NoteRevision } from "@repo/core/contract";
import { NotesRpc } from "@repo/core/protocol/rpc";
import { collectTraces } from "./trace-collector.ts";
import cli from "../apps/cli/package.json" with { type: "json" };
import backend from "../apps/server/package.json" with { type: "json" };
import { serverLayer } from "../apps/server/src/server.ts";

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = createServer();
    probe.on("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();

      if (!address || Predicate.isString(address)) {
        return reject(new Error("Missing port"));
      }
      probe.close(() => resolve(address.port));
    });
  });

test("the browser sees only each operation's failures and transport errors", () => {
  type Client = typeof NotesClient.Service;
  expectTypeOf<Effect.Error<Client["list"]>>().toEqualTypeOf<
    StorageFailure | RpcClientError | Cause.TimeoutError
  >();
  expectTypeOf<Effect.Error<ReturnType<Client["create"]>>>().toEqualTypeOf<
    InvalidTitle | StorageFailure | RpcClientError | Cause.TimeoutError
  >();
  expectTypeOf<Effect.Error<ReturnType<Client["rename"]>>>().toEqualTypeOf<
    | InvalidTitle
    | StorageFailure
    | NoteNotFound
    | RevisionConflict
    | RpcClientError
    | Cause.TimeoutError
  >();
});

test("RPC and CLI use the same operations and persisted data", async () => {
  const directory = mkdtempSync(join(tmpdir(), "stack-hosts-"));
  const filename = join(directory, "notes.sqlite");
  const port = await freePort();
  const collector = await collectTraces();
  const server = ManagedRuntime.make(serverLayer(filename, port, collector.url));

  const clientLayer = RpcClient.layerProtocolHttp({ url: `http://127.0.0.1:${port}/rpc` }).pipe(
    Layer.provide(RpcSerialization.layerNdjson),
    Layer.provide(FetchHttpClient.layer),
  );

  try {
    await server.runPromise(Effect.void);

    const created = await Effect.gen(function* () {
      const client = yield* RpcClient.make(NotesRpc);

      const invalid = yield* Effect.flip(client.CreateNote({ title: "   " }));
      expect(invalid._tag).toBe("InvalidTitle");
      const missing = yield* Effect.flip(
        client.RenameNote({
          id: NoteId.make("missing"),
          revision: NoteRevision.make(1),
          title: "Draft",
        }),
      );
      expect(missing).toMatchObject({ _tag: "NoteNotFound", id: "missing" });

      return yield* client.CreateNote({ title: "Shared note" });
    }).pipe(Effect.provide(clientLayer), Effect.scoped, Effect.runPromise);

    const env = {
      ...process.env,
      NOTES_DB: filename,
      OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: collector.url,
    };

    const renamed = execFileSync(
      process.execPath,
      ["--experimental-strip-types", "apps/cli/src/main.ts", "rename", created.id, "1", "From CLI"],
      { env, encoding: "utf8" },
    );

    expect(renamed).toContain("From CLI");

    const notes = await Effect.gen(function* () {
      const client = yield* RpcClient.make(NotesRpc);

      return yield* client.ListNotes();
    }).pipe(Effect.provide(clientLayer), Effect.scoped, Effect.runPromise);

    expect(notes).toEqual([{ id: created.id, title: "From CLI", revision: 2 }]);

    const current = await Effect.gen(function* () {
      const client = yield* RpcClient.make(NotesRpc);

      return yield* client
        .RenameNote({ id: created.id, revision: created.revision, title: "Stale browser draft" })
        .pipe(Effect.catchTag("RevisionConflict", (conflict) => Effect.succeed(conflict.current)));
    }).pipe(Effect.provide(clientLayer), Effect.scoped, Effect.runPromise);

    expect(current).toEqual(notes[0]);

    // Lose the reply only after the actual server has committed and returned the result.
    let sends = 0;
    const loseReply: typeof fetch = async (input, init) => {
      sends++;
      const response = await fetch(input, init);
      await response.text();
      throw new TypeError("Lost acknowledgment");
    };
    const lost = await Effect.gen(function* () {
      const client = yield* RpcClient.make(NotesRpc);
      return yield* Effect.flip(client.CreateNote({ title: "Unacknowledged" }));
    }).pipe(
      Effect.provide(clientLayer),
      Effect.provideService(FetchHttpClient.Fetch, loseReply),
      Effect.scoped,
      Effect.timeout("3 seconds"),
      Effect.runPromise,
    );
    expect(lost._tag).toBe("RpcClientError");
    expect(sends).toBe(1);
    const reconciled = await Effect.gen(function* () {
      const client = yield* RpcClient.make(NotesRpc);
      return yield* client.ListNotes();
    }).pipe(Effect.provide(clientLayer), Effect.scoped, Effect.runPromise);
    expect(reconciled.map((item) => item.title)).toEqual(["From CLI", "Unacknowledged"]);
  } finally {
    await server.dispose();
    await collector.close();
    rmSync(directory, { recursive: true, force: true });
  }

  expect(collector.errors).toEqual([]);
  const resources = collector.batches.flatMap((batch) => batch.resourceSpans);

  const services = resources.map(({ resource }) =>
    Object.fromEntries(resource.attributes.map(({ key, value }) => [key, value.stringValue])),
  );
  expect(services).toContainEqual(
    expect.objectContaining({ "service.name": "stack-server", "service.version": backend.version }),
  );
  expect(services).toContainEqual(
    expect.objectContaining({ "service.name": "stack-cli", "service.version": cli.version }),
  );

  const spans = resources.flatMap((resource) =>
    resource.scopeSpans.flatMap((scope) => scope.spans),
  );

  expect(spans.some((span) => span.name === "notes.create" && span.status.code === 0)).toBe(true);
  const renameFailures = spans
    .filter((span) => span.name === "notes.rename" && span.status.code === 2)
    .flatMap((span) => span.events)
    .filter((event) => event.name === "exception")
    .flatMap((event) => event.attributes);
  expect(renameFailures).toContainEqual({
    key: "exception.type",
    value: { stringValue: "RevisionConflict" },
  });
  const databaseSpan = spans.find((span) => span.name === "sqlite.notes.create");
  expect(databaseSpan).toBeDefined();
  expect(
    spans.some(
      (span) =>
        span.name === "notes.create" &&
        span.traceId === databaseSpan?.traceId &&
        span.spanId === databaseSpan.parentSpanId,
    ),
  ).toBe(true);
});

test("CLI information and parse errors leave the workspace untouched", () => {
  const directory = mkdtempSync(join(tmpdir(), "stack-arguments-"));
  const workspace = join(directory, "workspace");
  try {
    for (const { argument, status, output } of [
      { argument: "--help", status: 0, output: "USAGE" },
      { argument: "--version", status: 0, output: cli.version },
      { argument: "rename", status: 1, output: "rename" },
    ]) {
      const result = spawnSync(process.execPath, ["apps/cli/src/main.ts", argument], {
        env: { ...process.env, NOTES_DB: join(workspace, "notes.sqlite") },
        encoding: "utf8",
      });
      expect(result.status).toBe(status);
      expect(result.stdout + result.stderr).toContain(output);
      expect(existsSync(workspace)).toBe(false);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
