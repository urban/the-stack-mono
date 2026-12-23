# Reference implementation instructions

Use [The Stack](https://the-stack.urbanfaubion.com/llms.txt) as the guide for technology choices, engineering principles, and development practices in this project.

## Review the specification first

Separate specifications from implementations. Start with [the Notes contract](packages/core/src/contract.ts), [RPC](packages/core/src/protocol/rpc.ts) and [migrations](packages/db-sqlite/src/migrations.ts). For shared changes show the specification before and after, affected callers and checks. Explain who can act, what is stored or exposed, how failures reach users and which guarantees need implementation review. Keep operation declarations independent of providers and link the evidence for success and failure.

Require distinct branded domain types. Decode external values and rows with Schema. Keep drafts editable, validate in core and accept only `NoteTitle` at the store. Never cast a string or number to a brand. Preserve exact error and service types. Keep work lazy, clients scoped and deadlines and retry limits explicit. Reconcile lost replies before replay.

Keep the [agent tools](packages/core/src/review.ts) separate from handlers and the optional Cluster host. Expose only request and status for a bound proposal. Only the trusted host can accept and deliver a human decision. Keep tokens and raw writes out of agent tools. Distinguish submission, durable acceptance and a committed rename.

Recheck permission, expiry and the exact proposal inside the Notes writer. Commit the receipt, shared rename and history event together. Keep [review migrations](packages/db-sqlite/src/review-migrations.ts) opt-in and Cluster messages in a separate file. Keep the normal CLI and server free of Cluster startup. Exercise races, decline, expiry, failure and a [fresh runner after interruption](tests/review.test.ts) with disposable data. Verify one committed event after a lost reply.

## Implementation and verification

Keep Effect warnings visible. Fix new warnings and remove resolved rows from [the inventory](effect-warnings.txt). For a retained use, review any source text change against the original site. Never add allowances or regenerate the inventory to pass.

Use Effect-native services, Schema, RPC, CLI, UI, and SQL. Domain rules and capability contracts belong to core; SQLite implements those contracts. Browser-safe exports must never import database or host code. Hosts own provider selection, migration readiness, and resource scopes.

Use explicit workspace exports and local runtime dependencies. Keep [web declarations](apps/web/src/interaction.ts) and [client requirements](apps/web/src/client.ts) independent of handlers and HTTP. Keep tests, fixtures and Workbench cases in web isolated from the live transport. Root integration tests exercise real providers on disposable data. When changing an import boundary, check an accepted path and a forbidden path through [the dependency graph](tests/boundaries.test.ts).

Run `pnpm check` before commits and handoff. It includes [patched lint probes](scripts/test-lint.sh) for application and test files. Preserve partial staging. Changes to `main` require a pull request and the GitHub Actions `check` job with no bypass. Review automatic fixes and resolve failures without bypassing hooks, weakening checks, or suppressing diagnostics. Use the shared Cloudflare and Effect Oxlint presets for lint policy. Keep tests through supported contracts and retain real database/browser evidence.
