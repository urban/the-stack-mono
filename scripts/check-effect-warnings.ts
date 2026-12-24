import { spawnSync } from "node:child_process";
import { checkWarnings } from "./effect-warnings.ts";

// The ordinary lint pass prints every diagnostic. Recheck the final formatted source without fixes.
const result = spawnSync("pnpm", ["--silent", "lint:types", "--format=json", "."], {
  encoding: "utf8",
  maxBuffer: 16 * 1024 * 1024,
  stdio: ["ignore", "pipe", "inherit"],
});
if (result.error) {
  throw result.error;
}
if (result.status !== 0) {
  process.stderr.write(result.stdout);
  throw new Error("The patched linter did not complete successfully");
}

const problems = checkWarnings(result.stdout);
if (problems.length > 0) {
  process.stderr.write(problems.join("\n") + "\n");
  process.exitCode = 1;
}
