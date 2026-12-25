import assert from "node:assert/strict";
import { Effect, Schedule, Schema } from "effect";
import { McpClient, McpProtocol } from "effect/ai";
import { FetchHttpClient } from "effect/http";
import { chromium } from "playwright";
import { createServer } from "vite";
import { loopbackPort } from "./feedback.ts";

// Run Vite in development mode. The inspector is intentionally absent in Vitest and builds.
process.env.NOTES_INSPECTOR_PORT = String(await loopbackPort());
const inspector = "http://127.0.0.1:" + process.env.NOTES_INSPECTOR_PORT;
const server = await createServer({
  root: "apps/web",
  server: { port: 0, open: false },
  logLevel: "warn",
});

const decodeTool = Schema.decodeUnknownSync(Schema.Struct({ result: Schema.Unknown }));
const decodeRows = Schema.decodeUnknownSync(
  Schema.Struct({
    rows: Schema.Array(Schema.Struct({ seq: Schema.Int, causedBy: Schema.optional(Schema.Int) })),
  }),
);
const decodeOutcome = Schema.decodeUnknownSync(
  Schema.Struct({
    source: Schema.Struct({ issued: Schema.Struct({ seq: Schema.Int }) }),
  }),
);

const inspect = Effect.gen(function* () {
  const transport = yield* McpClient.http({
    url: inspector + "/mcp",
    protocol: McpProtocol.v2025_11_25,
  });
  const client = yield* McpClient.make({ name: "notes-check", version: "1" }).pipe(
    Effect.provideService(McpClient.Transport, transport),
  );
  const tools = yield* client.listTools();
  const read = Effect.fnUntraced(function* (
    name: "list_entries" | "get_entry",
    args: { seq: number } | { tag: string },
  ) {
    const tool = tools.find((candidate) => candidate.name === name);
    assert.ok(tool, "Missing DevTools tool " + name);
    const reply = yield* client.callTool({ tool, arguments: args });
    assert.ok(!reply.isError, "DevTools failed to read " + name);
    return decodeTool(reply.structuredContent).result;
  });

  // Follow the Command back to its issuing update, independent of intervening query events.
  const { rows } = yield* read("list_entries", { tag: "CommandEnded" }).pipe(
    Effect.map(decodeRows),
    Effect.repeat({
      while: (page) => page.rows.length === 0,
      schedule: Schedule.spaced("100 millis"),
    }),
  );
  const ended = rows.at(-1);
  assert.ok(ended?.causedBy);
  const result = yield* read("get_entry", { seq: ended.causedBy });
  const { seq } = decodeOutcome(result).source.issued;
  const submitted = yield* read("get_entry", { seq });
  const command = yield* read("get_entry", { seq: ended.seq });
  assert.partialDeepStrictEqual(command, {
    name: "notes/Rename",
    issued: { seq },
    causedBy: ended.causedBy,
  });
  return { submitted, result };
}).pipe(Effect.timeout("15 seconds"), Effect.scoped);

try {
  await server.listen();
  const origin = server.resolvedUrls?.local[0];
  assert.ok(origin);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(15_000);
    const path = "/__workbench/StackNotes/rename-conflict";
    await page.goto(new URL(path, origin).href);
    const meta = await page.locator('meta[name="effect-ui-devtools"]').getAttribute("content");
    assert.equal(
      Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({ url: Schema.String })))(meta)
        .url,
      inspector,
    );

    await page.getByRole("button", { name: "Save title", exact: true }).click();
    await page
      .getByText(/This note changed elsewhere/)
      .first()
      .waitFor();

    const { submitted, result } = await Effect.runPromise(
      inspect.pipe(Effect.provide(FetchHttpClient.layer)),
    );
    const draft = "My roadmap draft";
    assert.partialDeepStrictEqual(submitted, {
      message: { _tag: "SubmittedRename" },
      model: { workspace: { _tag: "Saving", editor: { draft } } },
      commands: [{ name: "notes/Rename", args: { note: { revision: 1, title: draft } } }],
    });
    assert.partialDeepStrictEqual(result, {
      source: { _tag: "Command", name: "notes/Rename" },
      message: { _tag: "RenameFailed", error: { _tag: "RevisionConflict" } },
      model: {
        workspace: {
          _tag: "Ready",
          editor: { _tag: "Conflict", baseRevision: 1, note: { revision: 2 }, draft },
        },
      },
    });

    assert.equal(await page.getByLabel("Rename title").inputValue(), draft);
    process.stdout.write(
      `${path} SubmittedRename → Saving → notes/Rename → RenameFailed (RevisionConflict) → Ready, draft preserved\n`,
    );
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
}
