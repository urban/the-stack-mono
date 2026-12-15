#!/bin/sh
set -eu

consumer=$(mktemp -d "${TMPDIR:-/tmp}/stack-consumer.XXXXXXXX")
trap 'rm -rf "$consumer"' EXIT
pnpm export:defaults "$consumer/defaults"
cd "$consumer"
node --input-type=module <<'JS'
import { writeFileSync } from "node:fs";
import versions from "./defaults/versions.json" with { type: "json" };
const tools = ["@cloudflare/oxlint-config", "@effect/tsgo", "@types/node", "oxfmt", "oxlint", "tsrs", "typescript", "vitest"];
writeFileSync("package.json", JSON.stringify({
  private: true,
  type: "module",
  packageManager: versions.packageManager,
  dependencies: { effect: versions.dependencies.effect },
  devDependencies: Object.fromEntries(tools.map(name => [name, versions.devDependencies[name]])),
}));
JS
echo '{"extends":"./defaults/tsconfig.json","compilerOptions":{"types":["node"]}}' > tsconfig.json
echo 'export { default } from "./defaults/oxfmt.ts";' > oxfmt.config.ts
echo 'export { default } from "./defaults/oxlint.ts";' > oxlint.config.ts
echo 'import { testDefaults } from "./defaults/vitest.ts"; export default {test:testDefaults};' > vitest.config.ts
cat > consumer.test.ts <<'TS'
import { Effect } from "effect";
import { expect, test } from "vitest";
test("runs an Effect", () => {
  expect(Effect.runSync(Effect.succeed(42))).toBe(42);
});
TS

pnpm install --no-frozen-lockfile
bin=./node_modules/.bin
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
