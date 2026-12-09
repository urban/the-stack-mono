# The Stack Mono

A runnable, local-first Effect reference: create, list, and rename notes from an Effect UI browser app and an Effect CLI. Both invoke the same core operations against SQLite. A stale revision returns a typed conflict; the editor preserves the draft. The canonical anti-slop implementation and working verification gate live here.

## Run

Use Node **26.13.0** and pnpm **12.18.0** (see `.node-version` and `packageManager`). Run commands from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm check
pnpm dev
```

Open **http://127.0.0.1:4324**. The root command starts the local backend on loopback port **4323**, the Vite application on **4324**, and Effect UI's development inspector server on **4775**. Vite proxies `/rpc` to the backend so browser calls use one origin. Ctrl-C stops the development processes. Do not expose the development servers publicly.

No database server or separate migration command is needed. Hosts create `.data/notes.sqlite` and apply migrations before accepting work. Override `NOTES_DB` with a file path to use another workspace; server and CLI must use the same path to share data. `NOTES_PORT` changes the backend port; update the Vite proxy too if you change it.

In another terminal:

```sh
pnpm notes create "First note"
pnpm notes list
pnpm notes rename <id-from-list> <revision-from-list> "Renamed from CLI"
```

CLI results are JSON. Refresh the browser to see CLI changes. To try a conflict, select a note in the browser, rename it from the CLI using its current revision, then save a different browser title. Review the conflict and the retained draft before saving again against the new revision. Transport failures stop automatic retries: refresh authoritative data before repeating an uncertain write.

`pnpm server` runs only the backend. `pnpm build` builds the browser assets; serving a deployment is outside this example.

## Ownership

```text
the-stack-mono/
  apps/
    web/           Effect UI Model, Messages, Commands, Query, RPC client
    server/        Local Node process, RPC handlers, provider assembly
    cli/           Terminal arguments, output, exit status, assembly
  packages/
    core/          Domain rules, operations, capability contracts, safe RPC declarations
    db-sqlite/     SQLite implementation, migrations, transactions, row decoding
  tools/
    anti-slop/     Canonical lint source, licenses, provenance, rule scenarios
    telemetry.ts   Shared native Effect OTLP layer, selected by hosts
  tests/           Browser, cross-interface, dependency, and telemetry checks
```

`apps` contains things you run. `packages` contains reusable code they use. Start new capabilities as cohesive modules in core. Extract more packages when ownership, dependency enforcement, reuse, or independent verification requires it.

`NotesStore` is the **capability contract** requested by core operations. SQLite implements it. `NotesRpc` is the **transport contract** describing calls and serialized results/failures; handlers translate it into core operations. The web app imports browser-safe core exports and never loads SQLite, filesystem access, or host initialization. Core never imports providers or applications. The dependency checks cover literal module imports in production source; the browser build and real browser test provide additional evidence.

Internal RPC evolves with this application. A stable public HTTP API would be a separately versioned boundary when needed. No public HTTP API, MCP interface, model subprocess, synchronization, cloud host, or generalized worker pool is included in this first slice.

## Resource lifetimes

| Scope             | Owner and behavior                                                                                                                                                                      |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Application       | Server root owns the HTTP listener and telemetry exporter; shutdown closes them and flushes spans. The browser root owns its UI runtime for the page lifetime.                          |
| Workspace/session | Each host chooses a database file. Its SQLite Layer and migrated connection live in that host's scope. Two hosts can open the same file.                                                |
| Invocation        | RPC handlers run in server invocation fibers; caller source is server-provided. A CLI invocation builds and closes its own runtime. Caller context is illustrative, not authentication. |
| Operation         | A write owns its SQLite transaction. The note change and audit event commit together or roll back together. Spans enclose core and storage operations.                                  |

SQLite's scoped client serializes transactions on its connection. Its busy timeout bounds lock waits across processes. Revision checking and writes share one transaction; a stale revision returns `RevisionConflict` with the current note. Storage failures become the supported `StorageFailure`, not a successful fallback. Migration failure prevents readiness. There is no detached background job or extra state-machine library: the Effect UI Model and guarded Message transitions govern this workflow.

## Fast feedback

`pnpm check` formats, runs type-aware lint with Effect diagnostics and anti-slop, checks strict application and vendor types, builds the web app, and runs all tests. The pre-commit hook runs that same gate; review any automatic formatting/fixes before committing.

| Check                 | Evidence                                                                                                                                                           |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Core + Arbitrary      | Shared operations, invalid input, and schema-generated normalization properties through `@effect/vitest`.                                                          |
| Story                 | Message transitions prevent duplicate submits and preserve a conflicting draft.                                                                                    |
| Scene                 | Rendered form eligibility follows Model state.                                                                                                                     |
| Play                  | Real Commands execute against controlled implementations of production contracts.                                                                                  |
| SQLite                | Real file migrations, stale revisions, audit-trigger failure rollback, close and reopen.                                                                           |
| RPC + CLI + telemetry | Two real hosts share one database; RPC serializes a conflict; native OTLP emits spans from both hosts, including failed operations and parent-child relationships. |
| Chromium              | Actual UI → RPC → core → SQLite, including rename conflict, preserved draft, retry and refresh.                                                                    |
| Anti-slop             | Each of 23 enabled custom rules rejects an invalid fixture and accepts corrected source using actual Oxlint.                                                       |

For a narrower loop use `pnpm exec vitest run --project node`, `pnpm exec vitest run --project browser`, `pnpm typecheck`, or `pnpm lint`. Browser tests use temporary files and loopback ports **44319–44320**; leave those ports free. Playwright browsers are installed separately from package installation.

The Effect UI inspector appears as a corner button during `pnpm dev`. It shows messages, Model changes, Commands, queries, and causal chains. Its local agent endpoint is **http://127.0.0.1:4775/mcp**; dispatch is disabled. Production builds do not include this development plugin.

## Inspect backend traces

Hosts use Effect's native OTLP/HTTP JSON exporter. The default endpoint is **http://127.0.0.1:4318/v1/traces**. Set `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` to a full traces URL to change it; this example does not read the generic OTLP endpoint or protocol variables. No hosted account or Maple SDK is required.

Following the [Maple Local instructions](https://maple.dev/docs/local-mode/), install and start Maple in another terminal:

```sh
brew install Makisuo/tap/maple
MAPLE_TELEMETRY=off maple start --offline --host 127.0.0.1 --port 4318 --data-dir .data/maple
```

Then perform browser and CLI operations and inspect:

```sh
MAPLE_TELEMETRY=off maple services --local
MAPLE_TELEMETRY=off maple traces --local --service stack-server --since 15m
MAPLE_TELEMETRY=off maple traces --local --service stack-cli --since 15m
```

Open the dashboard URL printed by Maple. Look for `notes.create`, `notes.rename`, and their `sqlite.notes.*` children. The conflict produces an error span. Export is batched once per second and flushed on normal scope shutdown. Tests capture and decode real OTLP HTTP payloads without requiring Maple. Backend traces and the UI message inspector are separate inspection surfaces in this slice; browser-to-backend distributed tracing and OTLP logs/metrics are not implemented.

See [the verification record](VERIFICATION.md) for the tested checkout and Maple Local 0.6.4 results.

## Pins and provenance

The tested cohort is Effect/platform/SQLite/UI-devtools **4.2.1**, `@effect/tsgo` **0.74.2**, TSRS **7.1.0-beta.tsrs6**, TypeScript **7.0.2**, Oxlint/`@oxlint/plugins` **1.95.0**, and Oxfmt **0.79.0**. The beta TSRS pin is an explicit compatibility exception for Effect's patched type-aware lint runner; do not substitute stock Oxlint for `pnpm lint` or silently change checkers. Keep the lockfile and revalidate the cohort together when upgrading. Experimental/unstable Effect API warnings remain visible; correctness diagnostics are errors.

See [anti-slop provenance](tools/anti-slop/UPSTREAM.md), [integration record](tools/anti-slop/INTEGRATION.md), and the upstream MIT licenses. Vendored production source is preserved byte-for-byte. The original source record describes its historical integration; this repository's tested dependencies and canonical configuration are recorded separately. The documentation repository owns architectural policy; this repository owns runnable setup, pins, code, and verification.
