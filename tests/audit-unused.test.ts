import { expect, test } from "vitest";
import { auditUnused } from "../scripts/audit-unused.ts";
import { workspaceGraph } from "../scripts/workspace-graph.ts";
import type { Project } from "../scripts/workspace-graph.ts";

// Use real paths for Node resolution, but supply the entire source of each module in memory.
const audit = (entry: string) => {
  const project: Project = {
    name: "@repo/web",
    directory: "apps/web",
    exports: { ".": "./src/public.ts", "./review": "./src/review.ts" },
    dependencies: { effect: "catalog:", abandoned: "catalog:" },
    devDependencies: { "@effect/vitest": "catalog:", vitest: "catalog:" },
  };
  const files = {
    "main.ts": entry,
    "client.ts": "export const live = 1, spare = 2; export type Payload = string;",
    "public.ts": "export const external = 1;",
    "review.ts": "export const optional = 1;",
    "NotesApp.test.ts": 'import "@effect/vitest"; import { example } from "./interaction.ts";',
    "interaction.ts": "export const example = 1;",
    "components/example.cases.ts": 'import "../notesFixture.ts";',
    "notesFixture.ts": 'import "effect";',
    "orphanFixture.ts": 'import { spare } from "./client.ts";',
    "handlers.ts": 'import "./http.ts";',
    "http.ts": 'import "./handlers.ts";',
  };
  const graph = workspaceGraph(
    Object.entries(files).map(([name, source]) => ({
      project,
      file: "apps/web/src/" + name,
      source,
      runtime: !name.endsWith(".test.ts"),
    })),
  );
  return auditUnused(graph, [project]);
};

test("an orphaned cycle and a test-only path are distinct from published and discovered code", () => {
  const { roots, candidates } = audit('import { live as alias, type Payload } from "./client.ts";');
  expect(roots.optional).toEqual(["apps/web/src/review.ts"]);
  expect(candidates).toEqual({
    unreachable: [
      ["apps/web/src/handlers.ts", "apps/web/src/http.ts"],
      ["apps/web/src/orphanFixture.ts"],
    ],
    testOnly: ["apps/web/src/interaction.ts"],
    unusedExports: ["apps/web/src/client.ts#spare"],
    unusedDependencies: ["apps/web/package.json#abandoned"],
  });
});

test("a live lazy import protects its bindings and restores the entire reachable cycle", () => {
  const { candidates } = audit(
    'import("./client.ts"); export * from "./handlers.ts"; import type { example } from "./interaction.ts";',
  );
  expect(candidates.unreachable).toEqual([["apps/web/src/orphanFixture.ts"]]);
  expect(candidates.testOnly).toEqual([]);
  expect(candidates.unusedExports).toEqual([]);
});
