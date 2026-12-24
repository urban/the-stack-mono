import { Effect, Layer, Predicate, Schema } from "effect";
import type { Cause } from "effect";
import { FetchHttpClient } from "effect/http";
import { RpcClient, RpcSerialization } from "effect/rpc";
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { expect, expectTypeOf, it, test } from "@effect/vitest";
import type { RpcClientError } from "effect/rpc/RpcClientError";
import type {
  InvalidTitle,
  NoteNotFound,
  RevisionConflict,
  StorageFailure,
} from "@repo/core/contract";
import type { NotesClient } from "../apps/web/src/client.ts";
import { Note, NoteId, NoteRevision } from "@repo/core/contract";
import { NotesRpc } from "@repo/core/protocol/rpc";
import { collectTraces } from "./trace-collector.ts";
import cli from "../apps/cli/package.json" with { type: "json" };
import backend from "../apps/server/package.json" with { type: "json" };
import { serverLayer } from "../apps/server/src/server.ts";

const runHost = (host: "cli" | "server", env: NodeJS.ProcessEnv, ...args: ReadonlyArray<string>) =>
  new Promise<{ status: number; stdout: string; stderr: string }>((resolve, reject) => {
    execFile(
      process.execPath,
      [`apps/${host}/src/main.ts`, ...args],
      {
        env: { ...process.env, ...env },
        timeout: 8000,
        encoding: "utf8",
      },
      (error, stdout, stderr) => {
        const status = error ? error.code : 0;
        if (typeof status !== "number") {
          reject(error);
          return;
        }
        resolve({ status, stdout, stderr });
      },
    );
  });

const freePort = (port = 0) =>
  new Promise<number>((resolve, reject) => {
    const probe = createServer();
    probe.on("error", reject);
    probe.listen(port, "127.0.0.1", () => {
      const address = probe.address();

      if (!address || Predicate.isString(address)) {
        return reject(new Error("Missing port"));
      }
      probe.close(() => resolve(address.port));
    });
  });

test("the browser sees only each operation's failures and transport errors", () => {
  type Client = typeof NotesClient.Service;
  type TransportFailure = RpcClientError | Cause.TimeoutError;
  expectTypeOf<Effect.Error<Client["list"]>>().toEqualTypeOf<StorageFailure | TransportFailure>();
  expectTypeOf<Effect.Error<ReturnType<Client["create"]>>>().toEqualTypeOf<
    InvalidTitle | StorageFailure | TransportFailure
  >();
  expectTypeOf<Effect.Error<ReturnType<Client["rename"]>>>().toEqualTypeOf<
    InvalidTitle | StorageFailure | NoteNotFound | RevisionConflict | TransportFailure
  >();
});

// Exactly 120 UTF-16 units after trimming, with distinct sentinel titles on both paths.
const title = "private\n" + "x".repeat(110) + "😀";
const lostTitle = "RPC\n" + "y".repeat(114) + "😀";
const decodeNote = Schema.decodeUnknownSync(Schema.fromJsonString(Note));

it.live("RPC and CLI use the same operations and persisted data", () =>
  Effect.gen(function* () {
    const port = yield* Effect.promise(() => freePort());
    const collector = yield* Effect.scoped(
      Effect.gen(function* () {
        const directory = mkdtempSync(join(tmpdir(), "stack-hosts-"));
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => rmSync(directory, { recursive: true, force: true })),
        );
        const filename = join(directory, "notes.sqlite");
        const collector = yield* Effect.acquireRelease(
          Effect.promise(() => collectTraces()),
          (sink) => Effect.promise(() => sink.close()),
        );
        const env = {
          NOTES_DB: filename,
          NOTES_PORT: String(port),
          OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: collector.url,
        };
        yield* Layer.build(serverLayer(env));

        const clientLayer = RpcClient.layerProtocolHttp({
          url: `http://127.0.0.1:${port}/rpc`,
        }).pipe(Layer.provide(RpcSerialization.layerNdjson), Layer.provide(FetchHttpClient.layer));

        const ready = yield* Effect.promise(async () =>
          (await fetch(`http://127.0.0.1:${port}/health`)).text(),
        );
        expect(ready).toBe("ready");
        const oversized = yield* Effect.promise(() =>
          fetch(`http://127.0.0.1:${port}/rpc`, {
            method: "POST",
            body: "😀".repeat(16_385),
          }),
        );
        expect(oversized.status).toBe(413);
        const locker = yield* Effect.acquireDisposable(
          Effect.sync(() => new DatabaseSync(filename)),
        );
        // Reuse the HTTP protocol, but give each session a fresh, scoped RPC client.
        const transport = Effect.provideContext(yield* Layer.build(clientLayer));
        const connect = RpcClient.make(NotesRpc);
        yield* Effect.gen(function* () {
          const client = yield* connect;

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

          expect((yield* Effect.flip(client.CreateNote({ title: title + "x" })))._tag).toBe(
            "InvalidTitle",
          );
          const created = yield* client.CreateNote({ title: " A " });
          expect(created.title).toBe("A");

          locker.exec("BEGIN IMMEDIATE");
          const busy = yield* Effect.flip(client.CreateNote({ title: "PrivateLockedDraft" }));
          expect(busy).toMatchObject({
            _tag: "StorageFailure",
            message: "The local database operation failed.",
          });
          locker.exec("ROLLBACK");

          const rejected = yield* Effect.promise(() => runHost("cli", env, "create", "   "));
          expect(rejected).toMatchObject({ status: 1, stdout: "" });
          expect(rejected.stderr).toContain("InvalidTitle");
          const renamed = yield* Effect.promise(() =>
            runHost("cli", env, "rename", created.id, "1", " " + title + " "),
          );
          expect(renamed.status).toBe(0);
          expect(decodeNote(renamed.stdout)).toEqual({ id: created.id, title, revision: 2 });
          const notes = yield* client.ListNotes();
          expect(notes).toEqual([{ id: created.id, title, revision: 2 }]);
          const stale = yield* Effect.flip(
            client.RenameNote({
              id: created.id,
              revision: created.revision,
              title: "Stale browser draft",
            }),
          );
          expect(stale).toMatchObject({ _tag: "RevisionConflict", current: notes[0] });
        }).pipe(Effect.scoped, transport);

        // Lose the reply only after the actual server has committed and returned the result.
        let sends = 0;
        const loseReply: typeof fetch = async (input, init) => {
          sends++;
          const response = await fetch(input, init);
          await response.text();
          throw new TypeError("Lost acknowledgment");
        };
        const lost = yield* Effect.gen(function* () {
          const client = yield* connect;
          return yield* Effect.flip(client.CreateNote({ title: lostTitle }));
        }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, loseReply),
          Effect.scoped,
          Effect.timeout("3 seconds"),
          transport,
        );
        expect(lost._tag).toBe("RpcClientError");
        expect(sends).toBe(1);
        const reconciled = yield* Effect.gen(function* () {
          const client = yield* connect;
          return yield* client.ListNotes();
        }).pipe(Effect.scoped, transport);
        expect(reconciled.map((item) => item.title)).toEqual([title, lostTitle]);
        return collector;
      }),
    );
    expect(yield* Effect.promise(() => freePort(port))).toBe(port);
    expect(collector.errors).toEqual([]);
    expect(collector.raw.join("")).not.toMatch(
      /x{100}|y{100}|Stale browser draft|PrivateLockedDraft/,
    );
    const resources = collector.batches.flatMap((batch) => batch.resourceSpans);

    const spansFor = (serviceName: string, version: string) =>
      resources
        .filter(({ resource }) => {
          const attributes = Object.fromEntries(
            resource.attributes.map(({ key, value }) => [key, value.stringValue]),
          );
          return (
            attributes["service.name"] === serviceName && attributes["service.version"] === version
          );
        })
        .flatMap((resource) => resource.scopeSpans.flatMap((scope) => scope.spans));

    const spans = spansFor("stack-server", backend.version);
    const cliSpans = spansFor("stack-cli", cli.version);
    expect(cliSpans.some((span) => span.name === "notes.rename" && span.status.code === 0)).toBe(
      true,
    );
    expect(cliSpans.some((span) => span.name === "notes.create" && span.status.code === 2)).toBe(
      true,
    );
    const renameFailures = spans
      .filter((span) => span.name === "notes.rename" && span.status.code === 2)
      .flatMap((span) => span.events)
      .filter((event) => event.name === "exception")
      .flatMap((event) => event.attributes);
    expect(renameFailures).toContainEqual({
      key: "exception.type",
      value: { stringValue: "RevisionConflict" },
    });
    const failure = spans.find(
      (span) => span.name === "sqlite.notes.create" && span.status.code === 2,
    );
    expect(failure?.attributes).toContainEqual({
      key: "storage.reason",
      value: { stringValue: "LockTimeoutError" },
    });
    const databaseSpan = spans.find(
      (span) => span.name === "sqlite.notes.create" && span.status.code === 0,
    );
    expect(databaseSpan).toBeDefined();
    expect(
      spans.some(
        (span) =>
          span.name === "notes.create" &&
          span.status.code === 0 &&
          span.traceId === databaseSpan?.traceId &&
          span.spanId === databaseSpan.parentSpanId,
      ),
    ).toBe(true);
  }),
);

test("competing CLI processes migrate once and commit a single winner for one revision", async () => {
  const directory = mkdtempSync(join(tmpdir(), "stack-processes-"));
  const collector = await collectTraces();
  const env = {
    NOTES_DB: join(directory, "notes.sqlite"),
    OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: collector.url,
  };
  try {
    const [a, b] = await Promise.all([
      runHost("cli", env, "create", " A "),
      runHost("cli", env, "create", " B "),
    ]);
    expect([a.status, b.status]).toEqual([0, 0]);
    const first = decodeNote(a.stdout);
    expect(first).toMatchObject({ title: "A", revision: 1 });
    expect(decodeNote(b.stdout)).toMatchObject({ title: "B", revision: 1 });
    const attempts = await Promise.all([
      runHost("cli", env, "rename", first.id, "1", "Left"),
      runHost("cli", env, "rename", first.id, "1", "Right"),
    ]);
    const [winner, loser] = attempts.toSorted((left, right) => left.status - right.status);
    expect(loser).toMatchObject({ status: 1, stdout: "" });
    expect(loser?.stderr).toContain("RevisionConflict");
    expect(winner?.status).toBe(0);
    const saved = decodeNote(winner?.stdout);
    expect(saved).toMatchObject({ id: first.id, revision: 2 });
    expect(["Left", "Right"]).toContain(saved.title);
    const invalid = await runHost("cli", env, "rename", first.id, "2", title + "!");
    expect(invalid).toMatchObject({ status: 1, stdout: "" });
    expect(invalid.stderr).toContain("InvalidTitle");
    const list = await runHost("cli", env, "list");
    expect(list.status).toBe(0);
    expect(
      Schema.decodeSync(Schema.fromJsonString(Schema.Array(Note)))(list.stdout),
    ).toContainEqual(saved);
    using db = new DatabaseSync(env.NOTES_DB);
    expect(
      db.prepare("SELECT migration_id FROM effect_sql_migrations ORDER BY migration_id").all(),
    ).toEqual([{ migration_id: 1 }, { migration_id: 2 }]);
    expect(
      db
        .prepare("SELECT revision,title FROM note_events WHERE note_id=? ORDER BY revision")
        .all(first.id),
    ).toEqual([
      { revision: 1, title: "A" },
      { revision: 2, title: saved.title },
    ]);
    expect(db.prepare("PRAGMA journal_mode").get()).toEqual({ journal_mode: "wal" });
  } finally {
    await collector.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("a rejected upgrade blocks CLI and server startup, preserving data", async () => {
  const directory = mkdtempSync(join(tmpdir(), "stack-startup-"));
  const collector = await collectTraces();
  const env = {
    NOTES_DB: join(directory, "notes.sqlite"),
    NOTES_PORT: String(await freePort()),
    OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: collector.url,
  };
  try {
    expect((await runHost("cli", env, "create", "Before")).status).toBe(0);
    using db = new DatabaseSync(env.NOTES_DB);
    // The v1 ledger still has the v2 index, so migration 002 will fail.
    db.exec("DELETE FROM effect_sql_migrations WHERE migration_id=2");
    const [cliResult, serverResult] = await Promise.all([
      runHost("cli", env, "create", "Rejected"),
      runHost("server", env),
    ]);
    for (const result of [cliResult, serverResult]) {
      expect(result).toMatchObject({ status: 1, stdout: "" });
      expect(result.stderr).toContain("migration failed");
    }
    expect(db.prepare("SELECT title FROM notes").all()).toEqual([{ title: "Before" }]);
    expect(db.prepare("SELECT migration_id FROM effect_sql_migrations").all()).toEqual([
      { migration_id: 1 },
    ]);
    expect(await freePort(Number(env.NOTES_PORT))).toBe(Number(env.NOTES_PORT));
  } finally {
    await collector.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("invalid host configuration fails before startup without printing supplied values", async () => {
  const directory = mkdtempSync(join(tmpdir(), "stack-settings-"));
  const workspace = join(directory, "workspace");
  const filename = join(workspace, "notes.sqlite");
  try {
    writeFileSync(join(directory, "sentinel"), "");
    const failures = await Promise.all([
      runHost("server", { NOTES_DB: filename, NOTES_PORT: "0" }),
      runHost(
        "cli",
        { NOTES_DB: filename, OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: "file:///sentinel" },
        "list",
      ),
      runHost("cli", { NOTES_DB: filename + " " }, "list"),
      runHost("cli", { NOTES_DB: join(directory, "sentinel", "notes.sqlite") }, "list"),
    ]);
    expect(failures.map(({ stderr }) => stderr)).toEqual([
      expect.stringContaining("NOTES_PORT"),
      expect.stringContaining("OTEL_EXPORTER_OTLP_TRACES_ENDPOINT"),
      expect.stringContaining("NOTES_DB"),
      expect.stringContaining("NOTES_DB directory"),
    ]);
    for (const result of failures) {
      expect(result).toMatchObject({ status: 1, stdout: "" });
      expect(result.stderr).not.toMatch(/sentinel|\bat file:/);
    }
    expect(existsSync(workspace)).toBe(false);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("CLI information and parse errors leave the workspace untouched", async () => {
  const directory = mkdtempSync(join(tmpdir(), "stack-arguments-"));
  const workspace = join(directory, "workspace");
  try {
    for (const { argument, status, output } of [
      { argument: "--help", status: 0, output: "USAGE" },
      { argument: "--version", status: 0, output: cli.version },
      { argument: "rename", status: 1, output: "rename" },
    ]) {
      const result = await runHost("cli", { NOTES_DB: join(workspace, "notes.sqlite") }, argument);
      expect(result.status).toBe(status);
      expect(result.stdout + result.stderr).toContain(output);
      expect(existsSync(workspace)).toBe(false);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
