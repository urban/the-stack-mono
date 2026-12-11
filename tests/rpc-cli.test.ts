import { Effect, Layer, ManagedRuntime, Predicate } from "effect";
import { FetchHttpClient } from "effect/http";
import { RpcClient, RpcSerialization } from "effect/rpc";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { expect, test } from "vitest";
import { NotesRpc } from "@stack/core/protocol/rpc";
import { collectTraces } from "./trace-collector.ts";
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
        .RenameNote({ id: created.id, revision: 1, title: "Stale browser draft" })
        .pipe(Effect.catchTag("RevisionConflict", (conflict) => Effect.succeed(conflict.current)));
    }).pipe(Effect.provide(clientLayer), Effect.scoped, Effect.runPromise);

    expect(current).toEqual(notes[0]);
  } finally {
    await server.dispose();
    await collector.close();
    rmSync(directory, { recursive: true, force: true });
  }

  expect(collector.errors).toEqual([]);
  const resources = collector.batches.flatMap((batch) => batch.resourceSpans);

  const services = resources.flatMap((resource) =>
    resource.resource.attributes
      .filter((attribute) => attribute.key === "service.name")
      .map((attribute) => attribute.value.stringValue),
  );

  expect(services).toContain("stack-server");
  expect(services).toContain("stack-cli");

  const spans = resources.flatMap((resource) =>
    resource.scopeSpans.flatMap((scope) => scope.spans),
  );

  expect(spans.some((span) => span.name === "notes.create" && span.status.code === 0)).toBe(true);
  expect(spans.some((span) => span.name === "notes.rename" && span.status.code === 2)).toBe(true);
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
