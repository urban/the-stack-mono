import { Graph, Option } from "effect";
import { join, matchesGlob } from "node:path";
import { readWorkspace } from "./dependencies.ts";
import { workspaceGraph, workspaceSources } from "./workspace-graph.ts";
import type { Project, WorkspaceGraph } from "./workspace-graph.ts";

// Entry points loaded without imports. Keep discovery aligned with Vite and Vitest.
const entrypoints = (files: ReadonlyArray<string>, projects: ReadonlyArray<Project>) => {
  const published = projects
    .flatMap(({ directory, exports }) =>
      Object.values(exports ?? {}).map((path) => join(directory, path)),
    )
    .sort();
  const commands = new Set(
    projects.flatMap(({ directory, scripts }) =>
      Object.values(scripts ?? {}).flatMap((command) =>
        command.split(/\s+/).map((word) => join(directory, word)),
      ),
    ),
  );
  const optional = published.filter((file) => file.includes("/src/review"));
  return {
    application: files.filter((file) => matchesGlob(file, "apps/*/src/main.ts")),
    public: published.filter((file) => !optional.includes(file)),
    optional,
    development: files.filter(
      (file) => /\.config\.\w+$/.test(file) || (file.startsWith("scripts/") && commands.has(file)),
    ),
    workbench: files.filter((file) => matchesGlob(file, "apps/web/src/**/*.cases.ts")),
    test: files.filter(
      (file) =>
        file === "tests/browser-setup.ts" ||
        matchesGlob(file, "{packages,apps/web/src,tests}/**/*.test.ts"),
    ),
  };
};

// Peer requirements, compiler inputs and release tools can be used without an import.
const indirect = (project: Project, name: string) => {
  const tools = project.devDependencies;
  return (
    (project.directory === "." &&
      ["@changesets/cli", "@types/node", "typescript"].includes(name)) ||
    (name === "vitest" && Boolean(tools?.["@effect/vitest"])) ||
    (name === "@effect/platform-node" && Boolean(tools?.["@effect/ui-devtools"])) ||
    Object.values(project.scripts ?? {}).some((command) => command.split(/\s+/).includes(name))
  );
};

export const auditUnused = (modules: WorkspaceGraph, projects: ReadonlyArray<Project>) => {
  const files = [...modules.keys()].sort();
  const roots = entrypoints(files, projects);
  const ids = new Map<string, number>();
  const id = (file: string) => {
    const index = ids.get(file);
    if (index === undefined) {
      throw new Error("Uninspected entry or import: " + file);
    }
    return index;
  };
  const graph = Graph.directed<string, void>((draft) => {
    for (const file of files) {
      ids.set(file, Graph.addNode(draft, file));
    }
    for (const [file, { targets }] of modules) {
      for (const target of targets) {
        Graph.addEdge(draft, id(file), id(target), undefined);
      }
    }
  });
  const reachable = (start: Array<string>) =>
    new Set(Graph.values(Graph.dfs(graph, { start: start.map(id) })));
  const { test, ...other } = roots;
  const entries = new Set(Object.values(roots).flat());
  const outsideTests = reachable(Object.values(other).flat());
  const tests = reachable(test);
  const live = outsideTests.union(tests);
  const unreachable = Graph.stronglyConnectedComponents(graph)
    .map((group) => group.map((index) => Option.getOrThrow(Graph.getNode(graph, index))).sort())
    .filter(([file]) => !live.has(file))
    .sort(([a], [b]) => a.localeCompare(b));

  // A type-only import still needs its source. Ignore uses from disconnected modules.
  const consumed = new Map<string, Set<string>>();
  const dependencies = new Map<string, Set<string>>();
  for (const [file, { project, imports }] of modules) {
    if (!live.has(file)) {
      continue;
    }
    const used = dependencies.getOrInsertComputed(project.directory, () => new Set<string>());
    for (const { name, target, bindings } of imports) {
      used.add(name);
      if (target) {
        const names = consumed.getOrInsertComputed(target, () => new Set<string>());
        for (const binding of bindings) {
          names.add(binding);
        }
      }
    }
  }
  const unusedExports = files.flatMap((file) => {
    const bindings = consumed.get(file);
    if (entries.has(file) || !bindings || bindings.has("*")) {
      return [];
    }
    return (modules.get(file)?.exports ?? [])
      .filter((name) => !bindings.has(name))
      .map((name) => file + "#" + name);
  });
  const unusedDependencies = projects.flatMap((project) =>
    Object.keys({ ...project.dependencies, ...project.devDependencies })
      .filter((name) => !dependencies.get(project.directory)?.has(name) && !indirect(project, name))
      .map((name) => join(project.directory, "package.json") + "#" + name),
  );
  return {
    roots,
    candidates: {
      unreachable,
      testOnly: files.filter(
        (file) => modules.get(file)?.runtime && tests.has(file) && !outsideTests.has(file),
      ),
      unusedExports: unusedExports.sort(),
      unusedDependencies: unusedDependencies.sort(),
    },
  };
};

if (import.meta.main) {
  const { projects } = readWorkspace();
  const report = auditUnused(workspaceGraph(workspaceSources(projects)), projects);
  process.stdout.write(JSON.stringify(report, undefined, 2) + "\n");
}
