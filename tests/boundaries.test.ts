import { readFileSync, globSync } from "node:fs";
import { isBuiltin } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { expect, test } from "vitest";

import manifest from "../package.json" with { type: "json" };
import { externalVersions, readWorkspace } from "../scripts/dependencies.ts";

const policies = [
  { directory: "packages/core", external: /^(?:effect(?:\/|$))/ },
  {
    directory: "packages/db-sqlite",
    external: /^(?:effect(?:\/|$)|@repo\/core(?:\/|$)|@effect\/sql-sqlite-node(?:\/|$))/,
  },
  {
    directory: "apps/web",
    external: /^(?:effect(?:\/|$)|@repo\/core(?:\/|$))/,
  },
  {
    directory: "packages/host",
    external: /^(?:effect(?:\/|$)|node:|@repo\/(?:core|db-sqlite)(?:\/|$))/,
  },
  {
    directory: "apps/server",
    external:
      /^(?:effect(?:\/|$)|node:|@repo\/(?:core|host)(?:\/|$)|@effect\/platform-node(?:\/|$))/,
  },
  {
    directory: "apps/cli",
    external:
      /^(?:effect(?:\/|$)|node:|@repo\/(?:core|host)(?:\/|$)|@effect\/platform-node(?:\/|$))/,
  },
];

const imports = (file: string) => {
  const source = readFileSync(file, "utf8");

  return [...source.matchAll(/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)["']([^"']+)["']/g)].map(
    (match) => {
      const specifier = match[1];

      if (!specifier) {
        throw new Error(`Missing module specifier in ${file}`);
      }

      return specifier;
    },
  );
};

const { projects, catalog } = readWorkspace();

test("all external dependencies resolve to exact pins, including workspace-only tools", () => {
  const { dependencies, devDependencies } = externalVersions(catalog, projects);
  expect({ ...dependencies, ...devDependencies }).toEqual(catalog);
  expect(projects.map(({ directory }) => directory).sort()).toEqual(
    [".", ...policies.map(({ directory }) => directory)].sort(),
  );
  expect(manifest.scripts.lint).toContain("--tsrs-lint=" + catalog.tsrs + " ");
});

const pkg = (effect: string) => ({ name: "consumer", dependencies: { effect } });

test("rejects version drift and nonlocal internal links", () => {
  expect(() => externalVersions({ effect: "^4.2.1" }, [pkg("catalog:")])).toThrow(/exact pin/);
  expect(() => externalVersions({ effect: "4.2.1" }, [pkg("4.2.1")])).toThrow(/catalog:/);
  expect(() =>
    externalVersions({}, [{ name: "core" }, { name: "app", dependencies: { core: "*" } }]),
  ).toThrow(/workspace:/);
});

for (const { directory, dependencies, devDependencies } of projects) {
  test(directory + " owns its imports and respects dependency direction", () => {
    const policy = policies.find((entry) => entry.directory === directory);
    const patterns =
      directory === "."
        ? ["*.config.ts", "tests/**/*.ts", "scripts/**/*.ts", "tooling/**/*.ts"]
        : ["src/**/*.ts", "*.config.ts"];
    for (const path of globSync(patterns, { cwd: directory })) {
      const file = join(directory, path);
      const runtime = path.startsWith("src/") && !path.endsWith(".test.ts");
      for (const specifier of imports(file)) {
        if (!specifier.startsWith(".") && !isBuiltin(specifier)) {
          const name = specifier
            .split("/")
            .slice(0, specifier.startsWith("@") ? 2 : 1)
            .join("/");
          const declared = dependencies?.[name] ?? (runtime ? undefined : devDependencies?.[name]);
          if (!declared) {
            throw new Error(file + " must declare " + name);
          }
        }
        if (!runtime) {
          continue;
        }
        if (!policy) {
          throw new Error("Missing dependency direction for " + directory);
        }
        const target = specifier.startsWith(".")
          ? relative(process.cwd(), resolve(dirname(file), specifier))
          : undefined;
        const allowed =
          target === undefined
            ? policy.external.test(specifier)
            : target.startsWith(`${policy.directory}/`);

        expect(allowed, `${file} → ${specifier}`).toBe(true);
      }
    }
  });
}

// Read the specification without evaluating providers or importing the implementation.
// Keep the allowed local graph closed, including re-exports through another entry.
test("the independently importable specifications only depend on declarations", () => {
  const contracts = new Map([
    ["contract.ts", ["effect"]],
    ["protocol/rpc.ts", ["effect", "effect/rpc", "../contract.ts"]],
    ["review.ts", ["effect", "effect/ai", "effect/workflow", "./contract.ts"]],
  ]);
  for (const [entry, allowed] of contracts) {
    const specifiers = imports(join("packages/core/src", entry));
    expect(specifiers.length).toBeGreaterThan(0);
    for (const specifier of specifiers) {
      expect(allowed).toContain(specifier);
    }
  }
});
