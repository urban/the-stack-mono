import { globSync, readFileSync } from "node:fs";
import { createRequire, isBuiltin } from "node:module";
import { join, relative, resolve } from "node:path";
import { parseSync, Visitor } from "vite";
import type { ESTree } from "vite";
import type { readWorkspace } from "../scripts/dependencies.ts";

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

// A computed import cannot be followed without evaluating the program.
const imports = (file: string, source: string) => {
  const parsed = parseSync(file, source);
  if (parsed.errors.length > 0) {
    throw new Error(file + ": " + parsed.errors.map((error) => error.message).join(", "));
  }

  const names: Array<{ specifier: string; typeOnly: boolean }> = [];
  const add = (
    specifier: string,
    typeOnly = false,
    bindings: ESTree.ImportDeclaration["specifiers"] = [],
  ) => {
    const rule = restrictedImports.get(file);
    if (!typeOnly && rule?.module === specifier) {
      const allowed =
        bindings.length > 0 &&
        bindings.every(
          (binding) =>
            binding.type === "ImportSpecifier" &&
            (binding.importKind === "type" ||
              (binding.imported.type === "Identifier" &&
                rule.names.includes(binding.imported.name))),
        );
      if (!allowed) {
        throw new Error(
          `Only named ${rule.names.join(", ")} imports from ${specifier} are allowed in ${file}`,
        );
      }
    }
    names.push({ specifier, typeOnly });
  };
  const literal = (source: ESTree.Expression | ESTree.SpreadElement | undefined) => {
    if (source?.type === "Literal" && typeof source.value === "string") {
      add(source.value);
    } else if (
      source?.type === "TemplateLiteral" &&
      source.expressions.length === 0 &&
      source.quasis[0].value.cooked !== null
    ) {
      add(source.quasis[0].value.cooked);
    } else {
      throw new Error(file + " must use literal import paths");
    }
  };
  new Visitor({
    ImportDeclaration: ({ source, importKind, specifiers }) =>
      add(source.value, importKind === "type", specifiers),
    ExportAllDeclaration: ({ source }) => add(source.value),
    ExportNamedDeclaration: ({ source }) => {
      if (source) {
        add(source.value);
      }
    },
    TSImportType: ({ source }) => add(source.value, true),
    TSExternalModuleReference: ({ expression }) => add(expression.value),
    ImportExpression: ({ source }) => literal(source),
    CallExpression: ({ callee, arguments: args }) => {
      if (callee.type === "Identifier" && callee.name === "require") {
        literal(args[0]);
      }
    },
  }).visit(parsed.program);
  return names;
};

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

type Project = ReturnType<typeof readWorkspace>["projects"][number];
const testFile = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const extensions = "{ts,tsx,mts,cts,js,jsx,mjs,cjs}";

export const workspaceSources = (projects: ReadonlyArray<Project>) =>
  projects.flatMap((project) => {
    const { directory } = project;
    const patterns =
      directory === "."
        ? ["*.config.", "tests/**/*.", "scripts/**/*.", "tooling/**/*."]
        : ["*.config.", "src/**/*."];
    return globSync(
      patterns.map((pattern) => pattern + extensions),
      { cwd: directory },
    ).map((path) => {
      const file = join(directory, path);
      return {
        project,
        file,
        source: readFileSync(file, "utf8"),
        runtime: path.startsWith("src/") && !testFile.test(path),
      };
    });
  });

type Source = ReturnType<typeof workspaceSources>[number];

const dependency = ({ project, file, runtime }: Source, specifier: string, typeOnly: boolean) => {
  const { directory, dependencies, devDependencies } = project;
  const local = specifier.startsWith(".");
  const builtin = isBuiltin(specifier);
  const name = specifier
    .split("/")
    .slice(0, specifier.startsWith("@") ? 2 : 1)
    .join("/");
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
  if (builtin) {
    return;
  }

  // Resolve from the importing workspace, including its package exports, without loading the module.
  const target = relative(process.cwd(), createRequire(resolve(file)).resolve(specifier));
  if (local && directory !== "." && !target.startsWith(directory + "/")) {
    throw new Error("Cross-workspace path: " + edge);
  }
  if (local || name.startsWith("@repo/")) {
    return target;
  }
};

const checkReachable = (graph: ReadonlyMap<string, ReadonlyArray<string>>, root: string) => {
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
    for (const target of graph.get(file) ?? []) {
      visit(target, path + " → " + target);
    }
  };
  visit(root, root);
};

export const checkBoundaries = (sources: ReadonlyArray<Source>) => {
  const graph = new Map<string, Array<string>>();
  const runtime = new Set(
    sources
      .values()
      .filter((entry) => entry.runtime)
      .map((entry) => entry.file),
  );
  for (const source of sources) {
    const { file } = source;
    const edges: Array<string> = [];
    const allowed = declarations.get(file);
    const names = imports(file, source.source);
    if (allowed && names.length === 0) {
      throw new Error("Missing specification imports: " + file);
    }
    for (const { specifier, typeOnly } of names) {
      if (allowed && !allowed.includes(specifier)) {
        throw new Error("Non-declaration dependency: " + file + " → " + specifier);
      }
      const target = dependency(source, specifier, typeOnly);
      if (target && !target.endsWith(".json") && !target.endsWith(".css")) {
        edges.push(target);
      }
    }
    graph.set(file, edges);
  }
  for (const file of declarations.keys()) {
    if (!graph.has(file)) {
      throw new Error("Missing specification: " + file);
    }
  }
  for (const [file, targets] of graph) {
    for (const target of targets) {
      if (runtime.has(file) && !runtime.has(target)) {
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
