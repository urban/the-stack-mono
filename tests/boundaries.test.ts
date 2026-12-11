import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { expect, test } from "vitest";

const files = (root: string): Array<string> =>
  readdirSync(root, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? files(join(root, entry.name)) : [join(root, entry.name)],
  );

const policies = [
  { directory: "packages/core", external: /^(?:effect(?:\/|$))/, shared: [] },
  {
    directory: "packages/db-sqlite",
    external: /^(?:effect(?:\/|$)|@stack\/core(?:\/|$)|@effect\/sql-sqlite-node(?:\/|$))/,
    shared: [],
  },
  {
    directory: "apps/web",
    external: /^(?:effect(?:\/|$)|@stack\/core(?:\/|$)|@effect\/ui-devtools(?:\/|$))/,
    shared: [],
  },
  {
    directory: "apps/server",
    external:
      /^(?:effect(?:\/|$)|node:|@stack\/(?:core|db-sqlite)(?:\/|$)|@effect\/platform-node(?:\/|$))/,
    shared: ["tools/telemetry.ts"],
  },
  {
    directory: "apps/cli",
    external:
      /^(?:effect(?:\/|$)|node:|@stack\/(?:core|db-sqlite)(?:\/|$)|@effect\/platform-node(?:\/|$))/,
    shared: ["tools/telemetry.ts"],
  },
];

for (const policy of policies) {
  test(`${policy.directory} enforces its allowed dependency direction`, () => {
    for (const file of files(`${policy.directory}/src`).filter(
      (path) => path.endsWith(".ts") && !path.endsWith(".test.ts"),
    )) {
      const source = readFileSync(file, "utf8");

      const specifiers = [
        ...source.matchAll(/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)["']([^"']+)["']/g),
      ].map((match) => {
        const specifier = match[1];

        if (!specifier) {
          throw new Error(`Missing module specifier in ${file}`);
        }

        return specifier;
      });

      for (const specifier of specifiers) {
        const target = specifier.startsWith(".")
          ? relative(process.cwd(), resolve(dirname(file), specifier))
          : undefined;
        const allowed =
          target === undefined
            ? policy.external.test(specifier)
            : target.startsWith(`${policy.directory}/`) || policy.shared.includes(target);

        expect(allowed, `${file} → ${specifier}`).toBe(true);
      }
    }
  });
}
