#!/bin/sh
set -eu

# Keep intentionally invalid files out of application source and the root TS program.
probe=$(mktemp -d .lint-probe.XXXXXXXX)
trap 'rm -rf "$probe"' EXIT
mkdir -p "$probe/apps/example/src" "$probe/tests"
echo '{"extends":"../tsconfig.json","include":["apps/**/*.ts","tests/**/*.ts"]}' > "$probe/tsconfig.json"

cat > "$probe/apps/example/src/valid.ts" <<'TS'
import { Context, Effect } from "effect";
class Clock extends Context.Service<Clock, { readonly now: number }>()("Clock") {}
export const read: Effect.Effect<number, never, Clock> = Effect.map(Clock, clock => clock.now);
export const failure: Effect.Effect<never, string> = Effect.fail("offline");
export const value = await Effect.runPromise(Effect.succeed(1));
export const input: unknown = JSON.parse("1");
TS
cat > "$probe/tests/valid.test.ts" <<'TS'
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { HtmlLocator } from "effect/ui/html/testing";
export const input: unknown = JSON.parse("1");
it.effect("creates a locator", () =>
  Effect.sync(() => expect(HtmlLocator.role("button")).toBeDefined()));
it.live("checks a result", () => Effect.sync(() => expect(1 + 1).toBe(2)));
TS
pnpm --silent lint:types "$probe"

cat > "$probe/apps/example/src/invalid.ts" <<'TS'
import { Context, Effect, Layer } from "effect";
class Clock extends Context.Service<Clock, { readonly now: number }>()("Clock") {}
export const readInsideOperation = Effect.gen(function* () {
  return yield* Clock.pipe(Effect.provide(Layer.succeed(Clock, { now: 0 })));
});
export const read: Effect.Effect<number> = Effect.map(Clock, clock => clock.now);
export const failure: Effect.Effect<never> = Effect.fail("offline");
export const asserted = Effect.fail("offline") as Effect.Effect<never>;
export const erased = Effect.gen(function* () { return yield* Effect.fail<unknown>("offline"); });
Effect.succeed(1);
Promise.resolve(1);
export const input: string = JSON.parse("1");
TS
cat > "$probe/tests/invalid.test.ts" <<'TS'
import { Effect } from "effect";
import { expect, it } from "vitest";
export const input: string = JSON.parse("1");
it("drops an Effect", () => Effect.sync(() => expect(1).toBe(1)));
TS
cat > "$probe/tests/empty.test.ts" <<'TS'
import { Effect } from "effect";
import { it } from "@effect/vitest";
it.effect("never checks its result", () => Effect.succeed(42));
TS

if pnpm --silent lint:types --format=json "$probe" > "$probe/result.json"; then
  echo "The patched lint command accepted invalid source and test files" >&2
  exit 1
fi

node --input-type=module - "$probe" <<'JS'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const root = process.argv[2];
const { diagnostics } = JSON.parse(readFileSync(root + "/result.json", "utf8"));
const expectRule = (file, code, severity = "error") => assert.ok(
  diagnostics.some(d => d.filename === root + "/" + file && d.code === code && d.severity === severity),
  `Missing ${severity} ${code} in ${file}. Received ${JSON.stringify(diagnostics)}`,
);
for (const rule of [
  "effecttsgo(floating-effect)",
  "typescript(no-floating-promises)",
  "effecttsgo(missing-effect-context)",
  "effecttsgo(missing-effect-error)",
  "effecttsgo(unsafe-effect-type-assertion)",
  "effecttsgo(any-unknown-in-error-context)",
  "typescript(no-unsafe-assignment)",
]) {
  expectRule("apps/example/src/invalid.ts", rule);
}
expectRule("tests/invalid.test.ts", "typescript(no-unsafe-assignment)");
expectRule("tests/invalid.test.ts", "effecttsgo(floating-effect-in-vitest)");
expectRule("tests/empty.test.ts", "vitest(expect-expect)");
for (const rule of ["unstable-api-usage", "experimental-api-usage"]) {
  assert.ok(!diagnostics.some(d => d.code === `effecttsgo(${rule})`), `Unexpected ${rule}`);
}
expectRule("apps/example/src/invalid.ts", "effecttsgo(strict-effect-provide)", "warning");
JS
