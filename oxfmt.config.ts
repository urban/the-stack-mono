import { defineConfig } from "oxfmt";

export default defineConfig({
  printWidth: 100,
  ignorePatterns: [
    "**/node_modules/**",
    "**/dist/**",
    "pnpm-lock.yaml",
    "tools/anti-slop/src/**",
    ".data/**",
  ],
});
