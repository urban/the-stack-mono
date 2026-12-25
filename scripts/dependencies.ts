import { Schema } from "effect";
import { globSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { parse } from "yaml";

const Pins = Schema.Record(Schema.String, Schema.String);
const Workspace = Schema.Struct({
  name: Schema.String,
  exports: Schema.optional(Pins),
  scripts: Schema.optional(Pins),
  dependencies: Schema.optional(Pins),
  devDependencies: Schema.optional(Pins),
});
type Workspace = typeof Workspace.Type;

export const readWorkspace = () => {
  const { catalog, packages } = Schema.decodeUnknownSync(
    Schema.Struct({ catalog: Pins, packages: Schema.Array(Schema.String) }),
  )(parse(readFileSync("pnpm-workspace.yaml", "utf8")));

  const manifests = globSync([
    "package.json",
    ...packages.map((pattern) => pattern + "/package.json"),
  ]);
  const decode = Schema.decodeUnknownSync(Schema.fromJsonString(Workspace));
  const projects = manifests.sort().map((file) => ({
    directory: dirname(file),
    ...decode(readFileSync(file, "utf8")),
  }));

  return { catalog, projects };
};

export const externalVersions = (catalog: typeof Pins.Type, projects: ReadonlyArray<Workspace>) => {
  const internal = new Set(projects.map((project) => project.name));
  const dependencies: Record<string, string> = {};
  const devDependencies: Record<string, string> = {};

  for (const project of projects) {
    for (const field of ["dependencies", "devDependencies"] as const) {
      for (const [name, spec] of Object.entries(project[field] ?? {})) {
        if (internal.has(name)) {
          if (spec !== "workspace:*") {
            throw new Error(project.name + " must use workspace:* for " + name);
          }
          continue;
        }
        const pin = catalog[name];
        if (spec !== "catalog:" || !pin || !/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(pin)) {
          throw new Error(project.name + " must use catalog: with an exact pin for " + name);
        }
        if (field === "dependencies") {
          dependencies[name] = pin;
          delete devDependencies[name];
        } else if (!Object.hasOwn(dependencies, name)) {
          devDependencies[name] = pin;
        }
      }
    }
  }

  return { dependencies, devDependencies };
};
