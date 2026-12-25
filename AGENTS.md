# Reference implementation instructions

Use [The Stack](https://the-stack.urbanfaubion.com/llms.txt) as the guide for technology choices, engineering principles, and development practices in this project.

Consume [the setup defaults](README.md#adopt-the-stacks-tooling-defaults) from a reviewed Stack skill. Keep runnable examples, exact commands, compatibility tests and evidence for this application here.

## Review the specification first

Separate specifications from implementations. Start with [the Notes contract](packages/core/src/contract.ts), [RPC](packages/core/src/protocol/rpc.ts) and [migrations](packages/db-sqlite/src/migrations.ts). For shared changes show the specification before and after, affected callers and checks. Explain who can act, what is stored or exposed, how failures reach users and which guarantees need implementation review. Keep operation declarations independent of providers and link the evidence for success and failure.

Require distinct branded domain types. Decode external values and rows with Schema. Keep drafts editable, validate in core and accept only `NoteTitle` at the store. Never cast a string or number to a brand. Preserve exact error and service types. Keep work lazy, clients scoped and deadlines and retry limits explicit. Reconcile lost replies before replay.

Keep the [agent tools](packages/core/src/review.ts) separate from handlers and the optional Cluster host. Expose only request and status for a bound proposal. Only the trusted host can accept and deliver a human decision. Keep tokens and raw writes out of agent tools. Distinguish submission, durable acceptance and a committed rename.

Recheck permission, expiry and the exact proposal inside the Notes writer. Commit the receipt, shared rename and history event together. Keep [review migrations](packages/db-sqlite/src/review-migrations.ts) opt-in and Cluster messages in a separate file. Keep the normal CLI and server free of Cluster startup. Exercise races, decline, expiry, failure and a [fresh runner after interruption](tests/review.test.ts) with disposable data. Verify one committed event after a lost reply.

## Implementation and verification

For unfamiliar Effect APIs, read the consuming workspace's `node_modules/effect/AGENTS.md`, relevant examples and implementation. Check relevant tests in the matching upstream release when missing locally. Cite the version, paths and behavior you verified. Treat package files as read-only and import public exports.

Run `pnpm test:feedback` as part of `pnpm check`. For changed behavior, exercise the affected action itself and report the following evidence with disposable data. Missing evidence blocks handoff.

- For backend operations, capture OTLP export and separately retrieve a success and expected failure from Maple Local. Verify trace IDs, parent and child spans, statuses and exclusion of sensitive values. Stop the temporary instance.
- For Effect UI changes, reproduce the interaction in Effect UI DevTools. Report the case or route, actions, Messages, Model changes, Command outcomes and visible result. Keep dispatch disabled and inspect only synthetic data. Confirm browser and storage claims independently.

Unstable and experimental Effect APIs are allowed. Keep both API usage rules disabled in the shared Oxlint defaults. Fix all reported Effect warnings and lint errors.

Use `it.effect` from `@effect/vitest` for tests that run Effect programs. Use `it.live` when the test depends on real time. Let the runner close each test scope and use narrower scopes for resources that must close before the next assertion.

Apply [the test retirement rubric](https://the-stack.urbanfaubion.com/docs/concepts/automated-checks.md#when-can-a-test-be-retired) when changing a guarantee. Name the caller-visible fault and what still catches it after all cuts. Challenge uncertain replacements in isolation. Preserve distinct provider and browser evidence.

After removing a caller, run `pnpm audit:unused`. Follow the findings through helpers, fixtures, exports and dependencies. Confirm discovery, peers and external callers before deleting anything.

Use Effect-native services, Schema, RPC, CLI, UI, and SQL. Domain rules and capability contracts belong to core; SQLite implements those contracts. Browser-safe exports must never import database or host code. Hosts own provider selection, migration readiness, and resource scopes.

Use explicit workspace exports and local runtime dependencies. Keep [web declarations](apps/web/src/interaction.ts) and [client requirements](apps/web/src/client.ts) independent of handlers and HTTP. Keep tests, fixtures and Workbench cases in web isolated from the live transport. Root integration tests exercise real providers on disposable data. When changing an import boundary, check an accepted path and a forbidden path through [the dependency graph](tests/boundaries.test.ts).

Run `pnpm check` before commits and handoff. It includes [patched lint probes](scripts/test-lint.sh) for application and test files. Preserve partial staging. Changes to `main` require a pull request and the GitHub Actions `check` job with no bypass. Review automatic fixes and resolve failures without bypassing hooks, weakening checks, or suppressing diagnostics. Use the shared Cloudflare and Effect Oxlint presets for lint policy. Keep tests through supported contracts and retain real database/browser evidence.
