import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { checkWarnings, warningSites } from "./effect-warnings.ts";

const inventory = "effect-warnings.txt";
const read = (path: string) => readFileSync(path, "utf8");
const git = (...args: Array<string>) => execFileSync("git", args, { encoding: "utf8" });

function baseInventory() {
  const sha = process.env.EFFECT_WARNINGS_BASE;
  if (!sha && process.env.GITHUB_EVENT_NAME === "pull_request") {
    throw new Error("Missing the PR base commit for the Effect warning check");
  }
  if (!sha && !existsSync(".git")) {
    return undefined;
  }
  if (sha && !/^[0-9a-f]{40}$/.test(sha)) {
    throw new Error("Expected the PR base commit SHA");
  }
  const base = sha || "HEAD";
  // The first PR introducing the inventory has no previous file. Missing commits must fail.
  if (!git("ls-tree", "--name-only", base, "--", inventory).trim()) {
    return undefined;
  }
  return git("show", base + ":" + inventory);
}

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

const sites = warningSites(result.stdout, read);
const problems = checkWarnings(sites, read(inventory), baseInventory());
if (problems.length > 0) {
  process.stderr.write(problems.join("\n") + "\n");
  process.stderr.write("Fix new warnings and remove resolved entries from " + inventory + ".\n");
  process.exitCode = 1;
} else {
  process.stdout.write(
    `Checked ${sites.length} existing Effect warnings. No new or stale entries.\n`,
  );
}
