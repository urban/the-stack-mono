import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { expect, test } from "vitest";

const invalid = {
  "anti-slop/no-array-filter-map": "const items = [1, 2].filter(Boolean).map(String);",
  "anti-slop/no-reduce-accumulator-copy":
    "const result = [1, 2].reduce((acc, item) => acc.concat(item), []);",
  "anti-slop/no-chained-type-assertions": "const value = 1 as unknown as string;",
  "anti-slop/no-conditional-empty-object-spread":
    "const result = { ...(enabled ? { id: 1 } : {}) };",
  "anti-slop/no-known-value-widening": 'const value: Record<string, unknown> = { id: "known" };',
  "anti-slop/no-module-mocking": 'import { vi } from "vitest"; vi.mock("./notes");',
  "anti-slop/no-object-parameters": "function consume(value: object) { return value; }",
  "anti-slop/no-reflect-apply": "const value = Reflect.apply(operation, null, []);",
  "anti-slop/no-reflect-get": 'const value = Reflect.get(note, "title");',
  "anti-slop/no-runtime-typeof": 'const text = typeof value === "string";',
  "anti-slop/no-unsafe-dictionary-type": "type Values = Record<string, unknown>;",
  "anti-slop/no-shape-in-symbol-names": 'const noteShape = { id: "one" };',
  "anti-slop/no-unknown-parameters": "function consume(value: unknown) { return value; }",
  "anti-slop/no-unknown-returns": 'function read(): unknown { return "known"; }',
  "anti-slop/no-unknown-type-aliases": "type Value = unknown;",
  "anti-slop/no-widen-then-assert":
    'const value: unknown = { id: "known" }; const note = value as { id: string };',
  "anti-slop/require-readable-spacing":
    "const value = 1;\nexport function read() { return value; }",
  "anti-slop/require-safety-comment-for-type-assertion": "const result = value as string;",
  "anti-slop-effect/no-manual-effect-error-tag":
    'import { Effect } from "effect"; const result = work.pipe(Effect.catch((error) => error._tag === "Missing" ? Effect.succeed(0) : Effect.fail(error)));',
  "anti-slop-effect/no-manual-tag-comparison": 'const ready = message._tag === "Ready";',
  "anti-slop-effect/no-manual-tagged-construction": 'const event = { _tag: "Ready" };',
  "anti-slop-effect/no-service-constructor-imports":
    'import { makeNotes } from "./notes"; export const service = makeNotes();',
  "anti-slop-effect/prefer-effect-match":
    'const label = state === "ready" ? "Ready" : state === "failed" ? "Failed" : "Waiting";',
};

for (const [rule, source] of Object.entries(invalid)) {
  test(`${rule} rejects the mistake and accepts corrected source`, () => {
    const directory = mkdtempSync(join(tmpdir(), "stack-rule-"));
    const path = join(directory, "fixture.ts");
    const config = join(directory, "oxlint.json");

    try {
      writeFileSync(
        config,
        JSON.stringify({
          categories: { correctness: "off" },
          jsPlugins: [
            resolve("tools/anti-slop/src/index.ts"),
            resolve("tools/anti-slop/src/effect/index.ts"),
          ],
          rules: { [rule]: "error" },
        }),
      );
      writeFileSync(path, source);

      const rejected = spawnSync(
        resolve("node_modules/.bin/oxlint"),
        ["--config", config, "--format", "unix", path],
        { encoding: "utf8" },
      );

      expect(rejected.status, rejected.stdout + rejected.stderr).toBe(1);
      expect(rejected.stdout + rejected.stderr).toContain(rule.split("/")[1]);
      writeFileSync(path, "export const noteId = 'one';\n");

      const accepted = spawnSync(resolve("node_modules/.bin/oxlint"), ["--config", config, path], {
        encoding: "utf8",
      });

      expect(accepted.status, accepted.stdout + accepted.stderr).toBe(0);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
}

test("the application gate enables every canonical rule at error", () => {
  const config = readFileSync("oxlint.config.ts", "utf8");

  for (const rule of Object.keys(invalid)) expect(config).toContain(`"${rule}": "error"`);
});
