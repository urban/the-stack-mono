#!/bin/sh
set -eu

consumer=$(mktemp -d "${TMPDIR:-/tmp}/stack-consumer.XXXXXXXX")
trap 'rm -rf "$consumer"' EXIT
pnpm export:defaults "$consumer/defaults"
cd "$consumer"
node --input-type=module <<'JS'
import { writeFileSync } from "node:fs";
import versions from "./defaults/versions.json" with { type: "json" };
const tools = ["@changesets/cli", "@effect/vitest", "@cloudflare/oxlint-config", "@effect/tsgo", "@types/node", "oxfmt", "oxlint", "tsrs", "typescript", "vitest"];
writeFileSync("package.json", JSON.stringify({
  name: "consumer",
  private: true,
  type: "module",
  packageManager: versions.packageManager,
  dependencies: { effect: versions.dependencies.effect },
  devDependencies: Object.fromEntries(tools.map(name => [name, versions.devDependencies[name]])),
}));
JS
mkdir -p .changeset packages/example
cp defaults/changeset.json .changeset/config.json
echo 'packages: ["packages/*"]' > pnpm-workspace.yaml
echo '{"name":"example","version":"1.0.0","private":true}' > packages/example/package.json
echo '{"extends":"./defaults/tsconfig.json","compilerOptions":{"types":["node"]}}' > tsconfig.json
echo 'export { default } from "./defaults/oxfmt.ts";' > oxfmt.config.ts
echo 'export { default } from "./defaults/oxlint.ts";' > oxlint.config.ts
echo 'import { testDefaults } from "./defaults/vitest.ts"; export default {test:testDefaults};' > vitest.config.ts
cat > consumer.test.ts <<'TS'
import { Effect } from "effect";
import { expect, it } from "@effect/vitest";
it.effect("runs an Effect", () => Effect.gen(function* () {
  expect(yield* Effect.succeed(42)).toBe(42);
}));
TS

pnpm install --no-frozen-lockfile
bin=./node_modules/.bin
cat > .changeset/private.md <<'MD'
---
"example": patch
---

Check private package versioning.
MD
"$bin/changeset" version
node --input-type=module <<'JS'
import assert from "node:assert/strict";
import pkg from "./packages/example/package.json" with { type: "json" };
assert.equal(pkg.version, "1.0.1");
assert.equal(pkg.private, true);
JS
"$bin/oxfmt" --write .
tsrs=$(node -p "require('./package.json').devDependencies.tsrs")
TSRS_FAST=1 "$bin/effect-tsgo" --tsrs-lint="$tsrs" oxlint --type-aware .
"$bin/tsrs" --noEmit --fast -p tsconfig.json
"$bin/vitest" run

echo 'export const identity = (value) => value;' > invalid.ts
if "$bin/tsrs" --noEmit --fast -p tsconfig.json > diagnostic.log 2>&1; then
  echo "Strict mode failed to reject implicit any" >&2
  exit 1
fi
grep 'TS7006' diagnostic.log
