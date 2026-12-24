import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema } from "effect";
import { Note } from "@repo/core/contract";
import { loopbackPort, waitFor } from "./feedback.ts";

const port = await loopbackPort();
const url = "http://127.0.0.1:" + port;
using directory = mkdtempDisposableSync(join(tmpdir(), "notes-traces-"));
// Keep the developer's Maple configuration, credentials and database out of the check.
const env = {
  HOME: directory.path,
  PATH: process.env.PATH,
  MAPLE_TELEMETRY: "off",
  MAPLE_NO_UPDATE_CHECK: "1",
  MAPLE_LOCAL_URL: url,
  NOTES_DB: join(directory.path, "notes.sqlite"),
  OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: url + "/v1/traces",
};

function run(command: string, args: Array<string>, status = 0) {
  const result = spawnSync(command, args, { env, encoding: "utf8", timeout: 10_000 });
  if (result.error) {
    if (command === "maple" && "code" in result.error && result.error.code === "ENOENT") {
      throw new Error("Maple Local is required. See README.md under Verify the implementation.", {
        cause: result.error,
      });
    }
    throw result.error;
  }
  assert.equal(result.status, status, result.stderr);
  return result;
}

function query(...args: Array<string>) {
  const { stdout } = run("maple", ["--local", "--format", "json", ...args]);
  assert.doesNotMatch(stdout, /PrivateTitle|RejectedTitle|OriginalTitle/);
  return stdout;
}

const span = {
  spanId: Schema.NonEmptyString,
  spanName: Schema.String,
  serviceName: Schema.String,
  statusCode: Schema.String,
};
const search = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      spans: Schema.Array(
        Schema.Struct({
          ...span,
          traceId: Schema.String.check(Schema.isPattern(/^[a-f0-9]{32}$/)),
        }),
      ),
    }),
  ),
);
const detail = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      traceId: Schema.String,
      spans: Schema.Array(
        Schema.Struct({
          ...span,
          children: Schema.Array(Schema.Struct({ ...span, parentSpanId: Schema.String })),
        }),
      ),
    }),
  ),
);

run("maple", ["--version"]);
const server = spawn(
  "maple",
  ["start", "--offline", "--in-memory", "--host", "127.0.0.1", "--port", String(port)],
  { env, stdio: ["ignore", "ignore", "inherit"] },
);
const closed = new Promise<void>((resolve) => {
  server.once("close", () => resolve());
});
try {
  await waitFor("Maple Local readiness", async () => {
    if (server.exitCode !== null || server.signalCode) {
      throw new Error("Maple stopped during startup");
    }
    const response = await fetch(url + "/health", { signal: AbortSignal.timeout(1000) }).catch(
      () => undefined,
    );
    return response?.ok && (await response.text()).trim() === "OK" ? true : undefined;
  });

  const cli = "apps/cli/src/main.ts";
  const decode = Schema.decodeUnknownSync(Schema.fromJsonString(Note));
  const { id } = decode(run(process.execPath, [cli, "create", "OriginalTitle"]).stdout);
  const rename = [cli, "rename", id, "1"];
  const saved = decode(run(process.execPath, [...rename, "PrivateTitle"]).stdout);
  assert.equal(saved.revision, 2);
  const stale = run(process.execPath, [...rename, "RejectedTitle"], 1);
  assert.match(stale.stderr, /RevisionConflict/);

  // Ingestion is asynchronous. Look up each exact operation, then read its stored tree.
  const roots = await waitFor("two stored rename traces", async () => {
    const { spans } = search(
      query("traces", "--service", "stack-cli", "--span-name", "notes.rename"),
    );
    const found = spans.filter(
      (s) => s.spanName === "notes.rename" && s.serviceName === "stack-cli",
    );
    return found.length >= 2 ? found : undefined;
  });
  assert.equal(roots.length, 2);
  assert.equal(new Set(roots.map((s) => s.traceId)).size, 2);
  for (const status of ["Unset", "Error"]) {
    const root = roots.find((s) => s.statusCode === status);
    assert.ok(root, "Missing rename with status " + status);
    const tree = detail(query("trace", root.traceId));
    assert.equal(tree.traceId, root.traceId);
    const operation = tree.spans.find(
      (s) => s.spanId === root.spanId && s.spanName === root.spanName,
    );
    assert.equal(operation?.statusCode, status);
    assert.ok(
      operation?.children.some(
        (s) =>
          s.spanName === "sqlite.notes.rename" &&
          s.parentSpanId === root.spanId &&
          s.serviceName === root.serviceName &&
          s.statusCode === status,
      ),
      "Missing matching SQLite child",
    );
    process.stdout.write(
      `Maple ${root.traceId} ${status} notes.rename → sqlite.notes.rename, titles excluded\n`,
    );
  }
} finally {
  server.kill("SIGINT");
  const timeout = setTimeout(() => server.kill("SIGKILL"), 5000);
  await closed;
  clearTimeout(timeout);
  assert.notEqual(server.signalCode, "SIGKILL", "Maple did not shut down cleanly");
}
