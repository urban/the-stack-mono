import { isBuiltin } from "node:module";
import { workspaceGraph } from "../scripts/workspace-graph.ts";
import type { Reference, Source, WorkspaceGraph } from "../scripts/workspace-graph.ts";

const hosts = ["effect", "@repo/core", "@repo/host", "@effect/platform-node", "node:"];
export const runtimePackages = new Map([
  ["packages/core", ["effect"]],
  ["packages/db-sqlite", ["effect", "@repo/core", "@effect/sql-sqlite-node"]],
  ["packages/host", ["effect", "@repo/core", "@repo/db-sqlite", "node:"]],
  ["apps/web", ["effect", "@repo/core"]],
  ["apps/server", hosts],
  ["apps/cli", hosts],
]);

// These barrels also export live services. Inspect the original bindings before aliasing.
const restrictedImports = new Map([
  ["packages/core/src/protocol/rpc.ts", { module: "effect/rpc", names: ["Rpc", "RpcGroup"] }],
  ["packages/host/src/port.ts", { module: "effect", names: ["Schema"] }],
]);

const declarations = new Map([
  ["packages/core/src/contract.ts", ["effect"]],
  ["packages/core/src/protocol/rpc.ts", ["effect", "effect/rpc", "../contract.ts"]],
  ["packages/core/src/review.ts", ["effect", "effect/ai", "effect/workflow", "./contract.ts"]],
  ["packages/core/src/testing.ts", ["effect", "./contract.ts"]],
  [
    "apps/web/src/client.ts",
    ["effect", "effect/rpc", "effect/rpc/RpcClientError", "@repo/core/protocol/rpc"],
  ],
  ["apps/web/src/interaction.ts", ["effect", "effect/ui", "@repo/core/contract"]],
]);

const checkImport = (
  { project, file, runtime }: Source,
  { specifier, name, typeOnly, bindings = [] }: Reference,
) => {
  const rule = restrictedImports.get(file);
  if (!typeOnly && rule?.module === specifier) {
    const allowed =
      bindings.length > 0 &&
      bindings.every(
        (binding) =>
          binding.type === "ImportSpecifier" &&
          (binding.importKind === "type" ||
            (binding.imported.type === "Identifier" && rule.names.includes(binding.imported.name))),
      );
    if (!allowed) {
      throw new Error(
        `Only named ${rule.names.join(", ")} imports from ${specifier} are allowed in ${file}`,
      );
    }
  }
  const allowed = declarations.get(file);
  if (allowed && !allowed.includes(specifier)) {
    throw new Error("Non-declaration dependency: " + file + " → " + specifier);
  }
  const { directory, dependencies, devDependencies } = project;
  const local = specifier.startsWith(".");
  const builtin = isBuiltin(specifier);
  const edge = file + " → " + specifier;
  if (!local && !builtin && !dependencies?.[name] && (runtime || !devDependencies?.[name])) {
    throw new Error(file + " must declare " + name + (runtime ? " in dependencies" : ""));
  }
  if (
    file.startsWith("apps/web/src/") &&
    !typeOnly &&
    file !== "apps/web/src/http.ts" &&
    /^effect\/(http|rpc)(\/|$)/.test(specifier)
  ) {
    throw new Error("Web transport import outside http.ts: " + edge);
  }
  if (
    directory === "apps/web" &&
    name === "@repo/host" &&
    !runtime &&
    !(file === "apps/web/vite.config.ts" && specifier === "@repo/host/port")
  ) {
    throw new Error("Host import outside the port configuration: " + edge);
  }
  if (
    file.startsWith("apps/web/src/") &&
    !runtime &&
    (builtin || name === "@effect/platform-node")
  ) {
    throw new Error("Forbidden browser import: " + edge);
  }
  if (file === "packages/host/src/port.ts" && specifier !== "effect") {
    throw new Error("Port configuration must be standalone: " + edge);
  }
  if (
    runtime &&
    /^effect\/cluster(\/|$)/.test(specifier) &&
    file !== "packages/host/src/review.ts"
  ) {
    throw new Error("Cluster import outside the optional review host: " + edge);
  }
  if (runtime && !local) {
    const key = builtin && specifier.startsWith("node:") ? "node:" : name;
    if (!runtimePackages.get(directory)?.includes(key)) {
      throw new Error("Forbidden runtime import: " + edge);
    }
    if (directory === "apps/web" && /^effect\/(sql|cluster|process|cli)(\/|$)/.test(specifier)) {
      throw new Error("Forbidden browser import: " + edge);
    }
    if (
      directory === "packages/core" &&
      (/^effect\/(ui|sql|cluster|process|cli|http)(\/|$)/.test(specifier) ||
        (specifier.startsWith("effect/rpc") && file !== "packages/core/src/protocol/rpc.ts"))
    ) {
      throw new Error("Forbidden core import: " + edge);
    }
  }
};

const checkReachable = (graph: WorkspaceGraph, root: string) => {
  const web = root.startsWith("apps/web/src/");
  const controlled = web && /(?:fixture|demo|\.cases\.|\.test\.|\.spec\.)/i.test(root);
  const seen = new Set<string>();
  const visit = (file: string, path: string) => {
    if (seen.has(file)) {
      return;
    }
    seen.add(file);
    if (
      (web && file.startsWith("packages/core/src/review")) ||
      file.startsWith("packages/db-sqlite/src/review") ||
      (controlled && file === "apps/web/src/http.ts") ||
      file === "packages/host/src/review.ts"
    ) {
      throw new Error("Forbidden dependency: " + path);
    }
    for (const target of graph.get(file)?.targets ?? []) {
      visit(target, path + " → " + target);
    }
  };
  visit(root, root);
};

export const checkBoundaries = (sources: ReadonlyArray<Source>) => {
  const graph = workspaceGraph(sources, checkImport);
  for (const file of declarations.keys()) {
    const entry = graph.get(file);
    if (!entry) {
      throw new Error("Missing specification: " + file);
    }
    if (entry.imports.length === 0) {
      throw new Error("Missing specification imports: " + file);
    }
  }
  for (const [file, { targets, runtime }] of graph) {
    for (const target of targets) {
      if (runtime && !graph.get(target)?.runtime) {
        throw new Error("Runtime depends on a development entry: " + file + " → " + target);
      }
      if (file.startsWith("apps/web/src/") && /^apps\/web\/[^/]+\.config\./.test(target)) {
        throw new Error("Web test depends on build configuration: " + file + " → " + target);
      }
      if (!graph.has(target)) {
        throw new Error("Uninspected dependency: " + file + " → " + target);
      }
    }
    if (file.startsWith("apps/") && file.includes("/src/")) {
      checkReachable(graph, file);
    }
  }
};
