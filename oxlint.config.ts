import { defineConfig } from "oxlint";
import defaults from "./tooling/defaults/oxlint.ts";

export default defineConfig({
  ...defaults,
  ignorePatterns: [
    ...(defaults.ignorePatterns ?? []),
    "test-results/**",
    "playwright-report/**",
    ".data/**",
  ],
});
