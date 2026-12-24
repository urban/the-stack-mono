import cloudflare from "@cloudflare/oxlint-config";
import { recommended } from "@effect/tsgo/oxlint-presets";
import { defineConfig } from "oxlint";

export default defineConfig({
  extends: [cloudflare, recommended],
  categories: { correctness: "error" },
  options: { ...cloudflare.options, typeCheck: true, denyWarnings: false },
  env: cloudflare.env,
  ignorePatterns: [...cloudflare.ignorePatterns, "**/dist/**", "coverage/**"],
  overrides: [
    {
      files: [
        "**/*.{test,spec,integration,e2e}.{ts,tsx,mts,cts}",
        "**/__tests__/**/*.{ts,tsx,mts,cts}",
      ],
      rules: {
        // Keep the existing type-safety checks in TypeScript tests.
        "typescript/no-explicit-any": "error",
        "typescript/no-unsafe-argument": "error",
        "typescript/no-unsafe-assignment": "error",
        "typescript/no-unsafe-member-access": "error",
      },
    },
  ],
  rules: {
    "effecttsgo/unsafe-effect-type-assertion": "error",
    "effecttsgo/any-unknown-in-error-context": "error",
    "effecttsgo/promise-in-effect-success": "error",
    "effecttsgo/run-effect-inside-effect": "error",
    "effecttsgo/floating-effect": "error",
    "effecttsgo/floating-effect-in-vitest": "error",
    "effecttsgo/effect-fn-implicit-any": "error",
    "effecttsgo/missing-effect-context": "error",
    "effecttsgo/missing-effect-error": "error",
    "effecttsgo/missing-layer-context": "error",
    "effecttsgo/unstable-api-usage": "off",
    "effecttsgo/experimental-api-usage": "off",
    "effecttsgo/effect-try-without-catch": "warn",
    "effecttsgo/global-json-in-effect": "warn",
    "effecttsgo/leaking-requirements": "warn",
    "effecttsgo/strict-effect-provide": "warn",

    "typescript/await-thenable": ["error", { allowMixedPromiseArrays: false }],
    "vitest/expect-expect": [
      "error",
      {
        additionalTestBlockFunctions: ["it.effect", "it.live"],
        assertFunctionNames: [
          "expect",
          "expectTypeOf",
          "assert",
          "assertType",
          "scene.expect",
          "play.expect",
        ],
      },
    ],
    "vitest/no-standalone-expect": [
      "error",
      { additionalTestBlockFunctions: ["it.effect", "it.live"] },
    ],
  },
});
