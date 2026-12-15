import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import manifest from "../package.json" with { type: "json" };

import { externalVersions, readWorkspace } from "./dependencies.ts";

const destination = process.argv[2];
if (!destination || process.argv.length !== 3) {
  throw new Error("Usage: pnpm export:defaults <new-directory>");
}

const git = (...args: Array<string>) => execFileSync("git", args, { encoding: "utf8" });
const revision = git("rev-parse", "--verify", "HEAD").trim();
if (git("status", "--porcelain")) {
  throw new Error("Export from a clean Mono checkout so the revision identifies the defaults.");
}

const { catalog, projects } = readWorkspace();
const versions = {
  revision,
  node: readFileSync(".node-version", "utf8").trim(),
  packageManager: manifest.packageManager,
  ...externalVersions(catalog, projects),
};

mkdirSync(destination);
const write = (name: string, text: string) =>
  writeFileSync(join(destination, name), text, { flag: "wx" });
for (const name of ["tsconfig.json", "oxlint.ts", "oxfmt.ts", "vitest.ts"]) {
  write(name, git("show", revision + ":tooling/defaults/" + name));
}
write("changeset.json", git("show", revision + ":.changeset/config.json"));
write("LICENSE", git("show", revision + ":LICENSE"));
write("versions.json", JSON.stringify(versions, undefined, 2) + "\n");
