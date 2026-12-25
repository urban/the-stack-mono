import { globSync, readFileSync } from "node:fs";
import { createRequire, isBuiltin } from "node:module";
import { join, relative, resolve } from "node:path";
import { parseSync, Visitor } from "vite";
import type { ESTree } from "vite";
import type { readWorkspace } from "./dependencies.ts";

export type Project = ReturnType<typeof readWorkspace>["projects"][number];
const testFile = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const extensions = "{ts,tsx,mts,cts,js,jsx,mjs,cjs}";

export const workspaceSources = (projects: ReadonlyArray<Project>) =>
  projects.flatMap((project) => {
    const { directory } = project;
    const patterns =
      directory === "."
        ? ["*.config.", "tests/**/*.", "scripts/**/*.", "tooling/**/*."]
        : ["*.config.", "src/**/*."];
    return globSync(
      patterns.map((pattern) => pattern + extensions),
      { cwd: directory },
    )
      .sort()
      .map((path) => {
        const file = join(directory, path);
        return {
          project,
          file,
          source: readFileSync(file, "utf8"),
          runtime: path.startsWith("src/") && !testFile.test(path),
        };
      });
  });

export type Source = ReturnType<typeof workspaceSources>[number];

type Bindings = ESTree.ImportDeclaration["specifiers"];
export type Reference = {
  specifier: string;
  name: string;
  typeOnly: boolean;
  bindings?: Bindings;
};

const bindingName = (binding: Bindings[number]) => {
  if (binding.type === "ImportDefaultSpecifier") {
    return "default";
  }
  if (binding.type === "ImportSpecifier" && binding.imported.type === "Identifier") {
    return binding.imported.name;
  }
  return "*";
};

// A computed import cannot be followed without evaluating the program.
const inspect = (file: string, source: string) => {
  const parsed = parseSync(file, source);
  if (parsed.errors.length > 0) {
    throw new Error(file + ": " + parsed.errors.map((error) => error.message).join(", "));
  }

  const references: Array<Reference> = [];
  const exports: Array<string> = [];
  const add = (specifier: string, typeOnly = false, bindings?: Bindings) => {
    const name = specifier
      .split("/")
      .slice(0, specifier.startsWith("@") ? 2 : 1)
      .join("/");
    references.push({ specifier, name, typeOnly, bindings });
  };
  const literal = (source: ESTree.Expression | ESTree.SpreadElement | undefined) => {
    if (source?.type === "Literal" && typeof source.value === "string") {
      add(source.value);
    } else if (
      source?.type === "TemplateLiteral" &&
      source.expressions.length === 0 &&
      source.quasis[0].value.cooked !== null
    ) {
      add(source.quasis[0].value.cooked);
    } else {
      throw new Error(file + " must use literal import paths");
    }
  };
  new Visitor({
    ImportDeclaration: ({ source, importKind, specifiers }) =>
      add(source.value, importKind === "type", specifiers),
    ExportAllDeclaration: ({ source }) => add(source.value),
    ExportNamedDeclaration: ({ source, declaration, specifiers }) => {
      // Opaque consumers (including re-exports) protect the entire source module.
      if (source) {
        add(source.value);
      }
      for (const { exported } of specifiers) {
        if (exported.type === "Identifier") {
          exports.push(exported.name);
        }
      }
      if (declaration?.type === "VariableDeclaration") {
        for (const { id } of declaration.declarations) {
          if (id.type === "Identifier") {
            exports.push(id.name);
          }
        }
      } else if (declaration && "id" in declaration && declaration.id?.type === "Identifier") {
        exports.push(declaration.id.name);
      }
    },
    TSImportType: ({ source }) => add(source.value, true),
    TSExternalModuleReference: ({ expression }) => add(expression.value),
    ImportExpression: ({ source }) => literal(source),
    CallExpression: ({ callee, arguments: args }) => {
      if (callee.type === "Identifier" && callee.name === "require") {
        literal(args[0]);
      }
    },
  }).visit(parsed.program);
  return { references, exports };
};

// Both policies use the same resolved edges, including type imports and aliases.
export const workspaceGraph = (
  sources: ReadonlyArray<Source>,
  check?: (source: Source, reference: Reference) => void,
) => {
  const modules = sources.map((source) => {
    const { file, project } = source;
    const { references, exports } = inspect(file, source.source);
    const from = createRequire(resolve(file));
    const imports = references.map((reference) => {
      check?.(source, reference);
      const { specifier, name, bindings } = reference;
      const local = specifier.startsWith(".");
      // Resolve external packages too so a missing dependency cannot pass the guard.
      const path = isBuiltin(specifier)
        ? undefined
        : relative(process.cwd(), from.resolve(specifier));
      if (local && path && project.directory !== "." && !path.startsWith(project.directory + "/")) {
        throw new Error("Cross-workspace path: " + file + " → " + specifier);
      }
      const target =
        path && (local || name.startsWith("@repo/")) && !/\.(?:json|css)$/.test(path)
          ? path
          : undefined;
      return { name, target, bindings: bindings?.map(bindingName) ?? ["*"] };
    });
    const targets = imports.flatMap(({ target }) => (target ? [target] : []));
    return [file, { project, runtime: source.runtime, imports, targets, exports }] as const;
  });
  return new Map(modules);
};

export type WorkspaceGraph = ReturnType<typeof workspaceGraph>;
