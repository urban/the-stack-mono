import { defineConfig } from "oxfmt";
import defaults from "./tooling/defaults/oxfmt.ts";

export default defineConfig({
  ...defaults,
  ignorePatterns: [...(defaults.ignorePatterns ?? []), ".data/**"],
});
