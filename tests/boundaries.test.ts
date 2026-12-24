import { Schema } from "effect";
import { expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";

import manifest from "../package.json" with { type: "json" };
import { externalVersions, readWorkspace } from "../scripts/dependencies.ts";
import { workspaceSources } from "../scripts/workspace-graph.ts";
import { checkBoundaries, runtimePackages } from "./boundaries.ts";

const { projects, catalog } = readWorkspace();

test("all external dependencies resolve to exact pins, including workspace-only tools", () => {
  const { dependencies, devDependencies } = externalVersions(catalog, projects);
  expect({ ...dependencies, ...devDependencies }).toEqual(catalog);
  expect(projects.map(({ directory }) => directory).sort()).toEqual(
    [".", ...runtimePackages.keys()].sort(),
  );
  expect(manifest.scripts.lint).toContain("pnpm lint:types --fix .");
  expect(manifest.scripts["lint:types"]).toContain("--tsrs-lint=" + catalog.tsrs + " ");
});

test("each Effect consumer can inspect the pinned source and its agent examples", () => {
  const decode = Schema.decodeUnknownSync(
    Schema.fromJsonString(Schema.Struct({ version: Schema.String })),
  );
  for (const project of projects) {
    if (!project.dependencies?.effect && !project.devDependencies?.effect) {
      continue;
    }
    const from = createRequire(resolve(project.directory, "package.json"));
    const root = dirname(from.resolve("effect/package.json"));
    const guide = readFileSync(join(root, "AGENTS.md"), "utf8");
    const examples = Array.from(
      guide.matchAll(/\]\((\.\/ai-docs\/[\w/.-]+\.(?:ts|md))\)/g),
      ([, path]) => path,
    );
    expect(examples.some((path) => path.endsWith("LLMS.md"))).toBe(true);
    for (const path of examples) {
      expect(readFileSync(join(root, path), "utf8").trim()).not.toBe("");
    }
    expect(readFileSync(join(root, "src/Effect.ts"), "utf8")).toContain("export ");
    expect(decode(readFileSync(join(root, "package.json"), "utf8")).version).toBe(catalog.effect);
  }
});

const pkg = (effect: string) => ({ name: "consumer", dependencies: { effect } });

test("rejects version drift and nonlocal internal links", () => {
  expect(() => externalVersions({ effect: "^4.2.1" }, [pkg("catalog:")])).toThrow(/exact pin/);
  expect(() => externalVersions({ effect: "4.2.1" }, [pkg("4.2.1")])).toThrow(/catalog:/);
  expect(() =>
    externalVersions({}, [{ name: "core" }, { name: "app", dependencies: { core: "*" } }]),
  ).toThrow(/workspace:/);
});

const sources = workspaceSources(projects);

// Exercise the real declarations, package exports and source graph without editing the checkout.
const check = (examples: Readonly<Record<string, string>> = {}) =>
  checkBoundaries(
    sources.map((entry) => ({ ...entry, source: examples[entry.file] ?? entry.source })),
  );

test("workspace imports resolve through local declarations and supported entry points", () => {
  expect(() => check()).not.toThrow();
});

test("port validation may use Schema without initializing the host", () => {
  expect(() =>
    check({ "packages/host/src/port.ts": 'import { Schema } from "effect"' }),
  ).not.toThrow();
});

test("type imports, re-exports and literal dynamic imports work without scanning inert text", () => {
  expect(() =>
    check({
      "apps/web/src/notesFixture.ts": `
      // import "./http.ts"
      export const label = 'from "@repo/core/review-handlers"';
      export type { Note } from "@repo/core/contract";
      export const load = () => import(/* lazy */ "@repo/core/testing");
    `,
    }),
  ).not.toThrow();
});

test.each([
  ["apps/server/src/main.ts", 'import "effect/cluster"', /Cluster import/],
  ["apps/cli/src/main.ts", 'import "@repo/host/review"', /Forbidden dependency/],
  [
    "packages/host/src/runtime.ts",
    'import "@repo/db-sqlite/review-storage"',
    /Forbidden dependency/,
  ],
  ["packages/core/src/review.ts", 'export * from "./review-handlers.ts"', /Non-declaration/],
  ["packages/core/src/notes.ts", 'export * from "effect/ui/html"', /Forbidden core import/],
  ["packages/core/src/notes.ts", 'import("node:fs")', /Forbidden runtime import/],
  ["packages/core/src/notes.ts", 'require("node:sqlite")', /Forbidden runtime import/],
  ["packages/core/src/notes.ts", 'import "vitest"', /must declare vitest in dependencies/],
  ["packages/core/src/notes.ts", 'import "../../../apps/web/src/handlers.ts"', /Cross-workspace/],
  [
    "apps/web/src/handlers.ts",
    'import "@effect/platform-node"',
    /must declare @effect\/platform-node/,
  ],
  ["apps/web/src/handlers.ts", 'import "@repo/db-sqlite"', /must declare @repo\/db-sqlite/],
  ["apps/web/src/handlers.ts", 'import "@repo/host"', /must declare @repo\/host/],
  [
    "apps/web/src/handlers.ts",
    'export * from "@repo/core/src/notes.ts"',
    /not defined by "exports"/,
  ],
  ["apps/web/src/handlers.ts", 'export * from "@repo/core/review-handlers"', /review-handlers\.ts/],
  ["packages/core/src/protocol/rpc.ts", 'export * from "../notes.ts"', /Non-declaration/],
  ["packages/core/src/protocol/rpc.ts", 'export * from "effect/rpc"', /Only named/],
  ["packages/core/src/protocol/rpc.ts", 'import("effect/rpc")', /Only named/],
  ["packages/core/src/protocol/rpc.ts", 'import * as Rpc from "effect/rpc"', /Only named/],
  [
    "packages/core/src/protocol/rpc.ts",
    'import { RpcClient as Rpc } from "effect/rpc"',
    /Only named/,
  ],
  ["packages/core/src/testing.ts", 'import "./review-handlers.ts"', /Non-declaration/],
  ["apps/web/src/NotesApp.cases.ts", 'import("./http.ts")', /Forbidden dependency/],
  ["apps/web/src/NotesApp.test.ts", 'import("./http.ts")', /Forbidden dependency/],
  ["apps/web/src/NotesApp.test.ts", 'import "node:http"', /Forbidden browser import/],
  ["apps/web/src/NotesApp.test.ts", 'import "@effect/platform-node"', /Forbidden browser import/],
  ["apps/web/src/client.ts", 'import "./http.ts"', /Non-declaration/],
  ["apps/web/src/client.ts", 'import { RpcClient } from "effect/rpc"', /Web transport/],
  ["apps/web/src/interaction.ts", 'export * from "./handlers.ts"', /Non-declaration/],
  ["apps/web/src/notesFixture.ts", 'import "effect/http"', /Web transport/],
  ["apps/web/src/notesFixture.ts", 'import("effect/rpc/RpcClient")', /Web transport/],
  [
    "apps/web/src/handlers.ts",
    'import "../vite.config.ts"',
    /Runtime depends on a development entry/,
  ],
  ["apps/web/vite.config.ts", 'import "@repo/host"', /Host import outside/],
  ["packages/host/src/port.ts", 'export * from "./runtime.ts"', /must be standalone/],
  ["packages/host/src/port.ts", 'import { Layer } from "effect"', /Only named Schema/],
  ["apps/web/src/handlers.ts", 'import "effect/sql"', /Forbidden browser import/],
  [
    "apps/web/src/handlers.ts",
    "export const load = (name: string) => import(name)",
    /literal import/,
  ],
] as const)("rejects %s containing %s", (file, source, failure) => {
  expect(() => check({ [file]: source })).toThrow(failure);
});

test("a web test cannot obtain a Node transport through Vite configuration", () => {
  expect(() =>
    check({
      "apps/web/vite.config.ts": 'export { request } from "node:http"',
      "apps/web/src/NotesApp.test.ts": 'import { request } from "../vite.config.ts"',
    }),
  ).toThrow(/NotesApp\.test\.ts → apps\/web\/vite\.config\.ts/);
});

test("a web fixture cannot obtain the live RPC client through the protocol", () => {
  expect(() =>
    check({
      "packages/core/src/protocol/rpc.ts": 'export { RpcClient } from "effect/rpc"',
      "apps/web/src/notesFixture.ts": 'import { RpcClient } from "@repo/core/protocol/rpc"',
    }),
  ).toThrow(/Only named Rpc, RpcGroup/);
});

test("browser imports cannot reach internal handlers through a public core export", () => {
  expect(() =>
    check({
      "packages/core/src/notes.ts": 'export * from "./review-handlers.ts"',
    }),
  ).toThrow(/apps\/web.*notes\.ts → packages\/core\/src\/review-handlers\.ts/);
});

test("a fixture cannot load the live client through a local re-export", () => {
  expect(() =>
    check({
      "apps/web/src/notesFixture.ts": 'export * from "./main.ts"',
      "apps/web/src/main.ts": "export const load = () => import(/* lazy */ `./http.ts`)",
    }),
  ).toThrow(/notesFixture\.ts → apps\/web\/src\/main\.ts → apps\/web\/src\/http\.ts/);
});
