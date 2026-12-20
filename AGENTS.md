# Reference implementation instructions

Use [The Stack](https://the-stack.urbanfaubion.com/llms.txt) as the guide for technology choices, engineering principles, and development practices in this project.

## Review the specification first

Separate specifications from implementations. Start with [the Notes contract](packages/core/src/contract.ts), [RPC](packages/core/src/protocol/rpc.ts) and [migrations](packages/db-sqlite/src/migrations.ts). For shared changes show the specification before and after, affected callers and checks. Explain who can act, what is stored or exposed, how failures reach users and which guarantees need implementation review. Keep operation declarations independent of providers and link the evidence for success and failure.

Require distinct branded domain types. Decode external values and rows with Schema. Keep drafts editable, validate in core and accept only `NoteTitle` at the store. Never cast a string or number to a brand. Preserve exact error and service types. Keep work lazy, clients scoped and deadlines and retry limits explicit. Reconcile lost replies before replay.

Keep the [agent tools](packages/core/src/review.ts) separate from handlers and the optional Cluster host. Bind decisions to the exact proposal, authorized reviewer, revision and expiry. No agent tool can approve a request or see its token. Exercise restart, decline, duplicate delivery and expiry with a disposable database. Keep the normal CLI and server free of Cluster startup.

## Implementation and verification

Use Effect-native services, Schema, RPC, CLI, UI, and SQL. Domain rules and capability contracts belong to core; SQLite implements those contracts. Browser-safe exports must never import database or host code. Hosts own provider selection, migration readiness, and resource scopes.

Run `pnpm check` before handoff. Review automatic fixes and resolve failures without bypassing hooks, weakening checks, or suppressing diagnostics. Use the shared Cloudflare and Effect Oxlint presets for lint policy. Keep tests through supported contracts and retain real database/browser evidence.
