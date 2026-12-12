# Changesets

Changesets records version bumps and changelog entries for the private apps and packages in this workspace.

1. Run `pnpm changeset` for a change that should appear in a package changelog. Choose the affected packages and their SemVer bumps, then commit the generated Markdown file with the change.
2. Run `pnpm changeset status` to preview pending version bumps.
3. Run `pnpm changeset version` when ready to apply the bumps. Review the package manifests, changelogs, and consumed changesets, then run `pnpm check` before committing the version changes.

See the [Changesets documentation](https://changesets.dev/guide/getting-started).
