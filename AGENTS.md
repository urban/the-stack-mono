# Reference implementation instructions

Use Effect-native services, Schema, RPC, CLI, UI, and SQL. Domain rules and capability contracts belong to core; SQLite implements those contracts. Browser-safe exports must never import database or host code. Hosts own provider selection, migration readiness, and resource scopes.

Run `pnpm check` before handoff. Review automatic fixes and resolve failures without bypassing hooks, weakening checks, or suppressing diagnostics. Preserve canonical anti-slop provenance and licenses; changes to vendored rule behavior require focused tests and a provenance note. Keep tests through supported contracts and retain real database/browser evidence.
