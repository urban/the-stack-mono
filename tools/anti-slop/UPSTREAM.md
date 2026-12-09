# Upstream provenance

> Historical source record carried from the original Stack snapshot. Installer references and original tool versions below describe that snapshot, not this repository. See `INTEGRATION.md` for the current canonical integration.

- Source: https://github.com/dmmulroy/anti-slop
- Immutable source commit: `13909c9e07590f5a85d93c62712259fe14a883f7`
- Retrieved: 2026-11-12
- Upstream commit date: 2026-10-14 (commit message: `Merge pull request #45 from haydenbleasel/feat/group-singleline-bindings`)
- License: MIT, copyright (c) 2026 Dillon Mulroy; see `LICENSE`.
- Copied paths: upstream `src/` production files (36 files: 35 `.ts` implementations and one `.d.ts`) into this `src/` tree; upstream `LICENSE` into this directory.
- Runtime dependency: `@oxlint/plugins` exactly `1.78.0`, matching upstream `package.json`. The plugin entry points are TypeScript files loaded through Oxlint's `jsPlugins` configuration. The optional Effect rules are separate under `src/effect/`.
- Build/runtime requirements: a compatible Oxlint version and `@oxlint/plugins`; source is TypeScript and the upstream package does not publish compiled output. Upstream development checks additionally require its pinned pnpm toolchain, Oxlint, TypeScript, and tsx.
- Upstream `scripts/` contains only `sync-skill-assets.mjs`, a repository-maintenance script that copies plugin source into the upstream install skill while dropping test files. It assumes the upstream skill layout and is not part of consumer runtime or installation. No `script/` directory exists at this commit. That script and the upstream standalone installer skill were intentionally not copied.
- `scripts/install.mjs` in this directory is The Stack integration glue, not upstream code. It performs a fresh, no-overwrite copy and records the installed snapshot identity; it does not change lint configuration or dependencies.
- Intentional deviations: upstream `*.test.ts` files were excluded because they are test fixtures, not plugin runtime. No production source was modified. No generated or compiled files were needed. Root TypeScript checks exclude this vendor tree because it is upstream consumer code requiring `@oxlint/plugins` and TS extension settings; the pinned upstream lint, test, and typecheck suite was run separately against the exact source commit.
- Copied source inventory: `src/index.ts`; `src/rules/*.ts` (19 rule implementations); `src/shared/*.ts` (6 helpers); `src/effect/index.ts`, `src/effect/rules/*.ts` (5 implementations), `src/effect/shared/tagged-values.ts`; and `src/vendor/eslint-stylistic/{LICENSE,UPSTREAM.md,padding-line-ast.ts,padding-line-between-statements.ts,padding-line-options.d.ts}`.
