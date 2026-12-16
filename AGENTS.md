# Reference implementation instructions

Use [The Stack](https://the-stack.urbanfaubion.com/llms.txt) as the guide for technology choices, engineering principles, and development practices in this project.

Use Effect-native services, Schema, RPC, CLI, UI, and SQL. Domain rules and capability contracts belong to core; SQLite implements those contracts. Browser-safe exports must never import database or host code. Hosts own provider selection, migration readiness, and resource scopes.

Run `pnpm check` before handoff. Review automatic fixes and resolve failures without bypassing hooks, weakening checks, or suppressing diagnostics. Use the shared Cloudflare and Effect Oxlint presets for lint policy. Keep tests through supported contracts and retain real database/browser evidence.
