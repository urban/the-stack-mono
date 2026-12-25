# The Stack Mono

Build an Effect and TypeScript application from a working monorepo. The included Notes app shows how a browser and a CLI can share validation, storage, and conflict handling. Follow a rename from the editor to SQLite, then replace Notes with your own feature.

You can use this repository on its own. For the reasoning behind the tools and architecture, read [The Stack](https://the-stack.urbanfaubion.com) alongside the code.

## Quick start

Use Node **26.13.0** and pnpm **12.29.0**. Run these commands from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open [Notes](http://127.0.0.1:4324) and create a note. The server creates `.data/notes.sqlite` and runs migrations automatically. Ctrl-C stops the development servers.

In either title field, Enter inserts a line break. To submit from the keyboard, press Tab to focus **Create note** or **Save title**, then press Enter.

The create field and editor keep separate drafts while the page is open. Creating a note leaves an unsaved edit in place. Save the edit or choose **Discard changes** to select a different note. Renaming leaves your next create draft intact. Reloading the page discards both drafts.

To explore the UI without running the backend, run `pnpm workbench` instead. If `pnpm dev` is already running, open the [workbench index](http://127.0.0.1:4324/__workbench/) directly.

![The Notes app with three notes and an unsaved title edit](docs/notes.png)

## Try a conflict

1. Select a note in the browser and edit its title without saving.
2. In a second terminal, run `pnpm notes list`. Find the selected note in the JSON output.

   ```json
   [{ "id": "2a6f5c10-28bd-4f13-9026-0adc4ce34393", "title": "First note", "revision": 1 }]
   ```

3. Rename the note using **your own ID and revision** in place of the sample values.

   ```sh
   pnpm notes rename 2a6f5c10-28bd-4f13-9026-0adc4ce34393 1 "Renamed from CLI"
   ```

4. In the browser, click **Refresh** or **Save title**. The editor warns you about the change and keeps your draft. Review the new title in the list before saving again. With an untouched draft, Refresh loads the current title automatically.

You can also create a note with `pnpm notes create "First note"`. If a write loses its connection, refresh and check what was saved before repeating it.

For scripts, invoke `node apps/cli/src/main.ts` with the same arguments. Successful `list` writes a JSON array to stdout. Successful `create` and `rename` each write one JSON note. Domain errors leave stdout empty, print a tag and a short explanation to stderr and exit with status 1. A `RevisionConflict` reports the current revision. Run `list` to inspect the title before retrying. The CLI can print diagnostics to stderr even when a command succeeds.

## How it works

```text
Browser (Effect UI)         Terminal (Effect CLI)
        │                           │
    Effect RPC                      │
        │                           │
    Node server                     │
        └─────────────┬─────────────┘
                Core operations
                      │
                  NotesStore
                      │
                    SQLite
```

Start with [the specification](packages/core/src/contract.ts). Read `NotesOperations` for the inputs, success, expected failures and required services of each operation. Check the [RPC declarations](packages/core/src/protocol/rpc.ts) for what reaches the browser and the [migrations](packages/db-sqlite/src/migrations.ts) for what remains on disk. Then open [the core operations](packages/core/src/notes.ts). Both [the RPC handlers](apps/server/src/server.ts) and [the CLI](apps/cli/src/main.ts) call them. The [SQLite adapter](packages/db-sqlite/src/notes.ts) checks revisions and commits each change with its audit event.

`@repo/core` exports `createNote`, `listNotes` and `renameNote` individually. The service and error schemas live in `@repo/core/contract` and the shared wire declarations in `@repo/core/protocol/rpc`. Note IDs and accepted titles must be well-formed Unicode. The shared schemas reject unpaired UTF-16 surrogates before SQLite can replace them. Creation and rename trim surrounding whitespace and require 1–120 UTF-16 code units after trimming. Internal newlines and emoji are valid. Delete would be a separate extension.

The [ordered schema migrations](packages/db-sqlite/src/migrations.ts) use Effect SQL's `Migrator.fromRecord`. The adapter waits for `SqliteMigrator.run` before exposing the store. Migration 001 creates the notes and audit tables. Migration 002 adds a nonunique index on event history without rewriting records. Append new numbered migrations and preserve applied entries in `effect_sql_migrations`. Exercise upgrades against a copy of the old schema with data.

The [startup checks](packages/db-sqlite/src/notes.ts) reserve the SQLite writer before inspecting the file. A new database must be empty. An existing one needs a contiguous prefix of the known migration IDs and names, readable Notes columns and the history index if migration 002 is recorded. Before committing, the adapter checks that the complete ledger and expected schema are present. A nonzero `user_version`, unknown history or failed upgrade blocks both the CLI operation and the server listener. Check which version wrote the file and inspect a backup before recovery. Never edit the ledger to force startup.

Every create and rename inserts one `note_events` row with the note's `note_id`, resulting `revision` and normalized `title` in the same transaction as the note. A stale write or failed audit insert leaves both tables unchanged.

## Review a change with an agent

Ask the agent to show the specification before and after, the callers it affects and evidence for one success and one failure. Here is what to look for on a rename.

| Review question                      | Where to check                                                                                                                                                                                                                           |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Can a draft reach storage unchecked? | [The contract](packages/core/src/contract.ts) distinguishes `RenameInput` from an accepted `Note`. Core trims the string and verifies `NoteTitle`. The store requires that brand.                                                        |
| Can an ID and a title be mixed up?   | [Type tests](packages/core/src/contract.test.ts) keep `NoteId`, `NoteRevision` and `NoteTitle` distinct. The CLI, RPC and database decode raw values with Schema. Wire values remain strings and numbers.                                |
| What data survives or leaves?        | Every accepted title remains in history. A conflict returns the current note, including its title. Review these choices before exposing a new interface.                                                                                 |
| What happens after a lost reply?     | The [RPC test](tests/rpc-cli.test.ts) drops a real reply after a create. One note was committed. The [UI test](apps/web/src/NotesApp.test.ts) blocks another submission until refresh. Retrying a create with a new ID risks duplicates. |

For outbound reads see the [HTTP policy example](packages/core/src/http-policy.test.ts). It uses controlled time and synthetic responses to verify lazy execution, bounded attempts, per-item recovery, a 4 KiB response limit and cancellation during backoff. Each attempt releases rejected responses before retry or recovery. The five-second deadline includes server-requested waits and body consumption. Run `pnpm exec vitest run --project node packages/core/src/http-policy.test.ts`. This example runs independently of the Notes client.

## Try a durable agent approval

The [local harness](tests/review.test.ts) starts an Effect AI toolkit and a single Effect Cluster runner on disposable data. It creates a note titled **Original** at revision 1, approves **Roadmap** and checks for revision 2 and exactly one new history event. No model, credentials, external service or live Notes database are needed.

```sh
pnpm exec vitest run --project node tests/review.test.ts
```

1. Read the [proposal and operation declarations](packages/core/src/review.ts) first. The host decodes a `ReviewRequest` and binds it to `reviewHandlers`. Changing the request ID, reviewer, note ID, expected revision, normalized title or absolute expiry creates a different execution. The target and title must round-trip through SQLite as well-formed Unicode.
2. The model can call only `RequestReview` and `ReviewStatus`. `Requested` acknowledges submission. The [workflow](packages/core/src/review-handlers.ts) waits for a `DurableDeferred` or its deadline. Once status is `Waiting`, the trusted host calls `decideReview(proposal, actor, decision)` with the authenticated reviewer. One decision wins. A wrong actor, expired proposal, unauthorized approval or competing decision fails with `ReviewUnavailable`.
3. `Approved` means the decision was saved. The trusted host calls `resumeReview(proposal)` to deliver that decision. The [writer](packages/db-sqlite/src/review-storage.ts) checks the exact proposal, current permission, expiry and revision. It calls the same core `renameNote` as the CLI and RPC server. Only `Renamed` confirms a committed receipt, note revision and event. `Declined`, `Expired`, `Denied`, `Stale` and `Missing` end the proposal without a rename.
4. After interruption or `StorageFailure`, reopen the [runtime](packages/host/src/review.ts) with the same directory and current permission function. Check status for the original proposal. Repeat an uncertain submission under the same identity. Use `resumeReview` to redeliver an accepted decision, retry a suspended failure after repair or finish a missing checkpoint. Each Cluster delivery or poll has a five-second caller timeout. Cluster persistence errors surface as `StorageFailure` without database details. A lost reply leaves the outcome uncertain. The writer reads the receipt before trying any write. `Unknown` and `Failed` grant no authority.

The previous workflow recorded decisions only. Its approvals cannot trigger the new workflow. The optional host now takes `reviewRuntime(directory, canRename)`. The directory must already exist. Keep its two files together across restarts. `cluster.sqlite` retains messages and replies, including proposals. In `notes.sqlite`, the [opt-in migration](packages/db-sqlite/src/review-migrations.ts) uses `review_migrations` and stores full proposals, decisions and terminal receipts in `rename_reviews`. Ordinary Notes migrations, the CLI and the server remain independent of Cluster.

The test supplies the human identity and a synchronous local permission check. A deployed host needs authentication, access controls and a retention policy for both files. Keep titles and completion tokens out of telemetry and model results. The harness tests one runner at a time. See [Agent workflows](https://the-stack.urbanfaubion.com/docs/concepts/agent-workflows).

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
    host/          Node-only configuration, SQLite and telemetry assembly
  tests/           Browser, cross-interface, dependency, and telemetry checks
```

`apps` contains things you run. `packages` contains reusable code they use. Start new capabilities as cohesive modules in core. Extract more packages when ownership, dependency enforcement, reuse, or independent verification requires it.

`NotesStore` is the **capability contract** requested by core operations. SQLite implements it. `NotesRpc` is the **transport contract** describing calls and serialized results/failures; handlers translate it into core operations. The web app imports browser-safe core exports and never loads SQLite, filesystem access, or host initialization. Core never imports providers or applications. The [boundary checks](tests/boundaries.test.ts) follow imports through local source files and workspace exports. For example, re-exporting review handlers through `@repo/core` would make them reachable from the browser and fail the check.

Each operation declares its own failures in [the RPC contract](packages/core/src/protocol/rpc.ts). Listing can fail with `StorageFailure`. Creating can also fail with `InvalidTitle`. Renaming adds `NoteNotFound` and `RevisionConflict`. The [browser client](apps/web/src/client.ts) derives these types from RPC and adds `RpcClientError` and `TimeoutError`. The [HTTP layer](apps/web/src/http.ts) makes one attempt per call and allows five seconds for a decoded response, including the [response body](tests/notes-client.test.ts). A timeout or lost reply can leave a committed write. Use **Refresh** to load the authoritative list before writing again. A matching title alone cannot identify which create succeeded.

Read the [interaction contract](apps/web/src/interaction.ts) for the Model, Messages, Commands and Query. The [handlers](apps/web/src/handlers.ts) translate client results into Messages. The [component](apps/web/src/NotesApp.ts) accepts only the pending request’s response. For renames it also checks the note ID and expected revision. These IDs identify attempts in the page and provide no server-side deduplication.

Internal RPC evolves with this application. A stable public HTTP API would be a separately versioned boundary when needed. No public HTTP API, MCP interface, model subprocess, synchronization, cloud host, or generalized worker pool is included in this first slice.

## Resource lifetimes

| Scope             | Owner and behavior                                                                                                                                                                      |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Application       | Server root owns the HTTP listener and telemetry exporter; shutdown closes them and flushes spans. The browser root owns its UI runtime for the page lifetime.                          |
| Workspace/session | Each host chooses a database file. Its SQLite Layer and migrated connection live in that host's scope. Two hosts can open the same file.                                                |
| Invocation        | RPC handlers run in server invocation fibers; caller source is server-provided. A CLI invocation builds and closes its own runtime. Caller context is illustrative, not authentication. |
| Operation         | A write owns its SQLite transaction. The note change and audit event commit together or roll back together. Spans enclose core and storage operations.                                  |

The server runs up to eight RPC handlers concurrently and rejects request bodies over 64 KiB with HTTP 413. This bounds each payload and active handlers. It does not cap the number of open connections or queued requests.

SQLite serializes transactions on its connection. Each lock wait has a one-second busy timeout and can block the Node event loop. After migrating, the host enables write-ahead logging (WAL). Concurrent first launches can collide during that switch, so that setting alone gets up to two retries spaced 10 ms apart. A Notes write is never automatically replayed. Revision checking and writes share one transaction; a stale revision returns `RevisionConflict` with the current note. Storage failures become the supported `StorageFailure`, not a successful fallback. Migration failure prevents readiness. There is no detached background job or extra state-machine library: the Effect UI Model and guarded Message transitions govern this workflow.

## Local configuration

`pnpm dev` starts the backend on loopback port **4323**, Vite on **4324**, and the development inspector on **4775**. Keep these servers local. Caller metadata provides context only. The example has no authentication.

- `NOTES_PORT=5000 pnpm dev` changes both the backend listener and Vite’s `/rpc` and `/health` proxy targets. Choose a free port distinct from the frontend and inspector.
- Set `NOTES_DB` to the same file path in both terminals to share a different database. Use a nonempty path without surrounding whitespace or a trailing slash. The hosts create missing parent directories. Configuration and startup errors identify the key or subsystem on stderr and stop startup.
- `pnpm server` starts only the backend. `pnpm build` produces browser assets. Deployment is outside this example.

## UI workbench

Run this command from the repository root to start Vite and open the [workbench index](http://127.0.0.1:4324/__workbench/).

```sh
pnpm workbench
```

The cases run in memory. Reload a case to reset it.

![The button matrix in the Effect UI workbench](docs/workbench.png)

| Case                                                                                    | What to try                                                                                                                                                                                             |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Button matrix](http://127.0.0.1:4324/__workbench/ButtonGallery/matrix)                 | Compare the shared button variants, label and icon combinations, disabled and busy states, and narrow layouts. Use Tab, Enter, Space, and the pointer. The toolbar buttons share a 44 px target height. |
| [Empty notes](http://127.0.0.1:4324/__workbench/StackNotes/empty)                       | Start with an empty workspace. Create, rename, or refresh notes through the real UI and Commands.                                                                                                       |
| [Editing a note](http://127.0.0.1:4324/__workbench/StackNotes/editing)                  | Start with Roadmap selected and edit its title.                                                                                                                                                         |
| [Rename conflict](http://127.0.0.1:4324/__workbench/StackNotes/rename-conflict)         | Save the prefilled draft. Check that the draft survives and the editor advances to the current revision, then save again.                                                                               |
| [Drawer loading](http://127.0.0.1:4324/__workbench/NoteDrawer/loading)                  | Inspect the open drawer while its request is held pending.                                                                                                                                              |
| [Open and load](http://127.0.0.1:4324/__workbench/NoteDrawer/open-and-load)             | Select Roadmap, then choose **Release response** in the drawer to see the content enter.                                                                                                                |
| [Close while loading](http://127.0.0.1:4324/__workbench/NoteDrawer/close-while-loading) | Select Roadmap, press Escape, and release the response. Check the exit, focus return, and that the drawer stays closed.                                                                                 |
| [Drawer error and retry](http://127.0.0.1:4324/__workbench/NoteDrawer/error-and-retry)  | Start from a failed load and choose **Retry** to recover.                                                                                                                                               |

Put `*.cases.ts` files beside the components or features they exercise. Each
`Case.make` key gives you a URL under `/__workbench/<ComponentName>/<case-key>`.
Render the shared controls and use the app's styles so a design change carries
through to the app. Use typed startup Messages for states you want to reach
through the real update path. A fixture Layer gives Commands and Query a known
dataset or a controllable response. The drawer is a workbench vignette built
with Effect UI Kit's Dialog and the Notes client contract.

When handing a change to an agent, give the **case URL, actions, expected
result, and evidence to return**. For visual changes, include the viewport or
state and ask for screenshots of the affected examples. For motion or focus,
ask for a real-browser check or recording. The Effect UI inspector can show
the Messages, Model changes, and Command outcomes along the way. Use
`HtmlPlay.fromCase` for a repeatable behavior check, as in
[the Notes tests](apps/web/src/NotesApp.test.ts).

For example, open **Close while loading**, select Roadmap, and press Escape.
Wait for the panel to slide out, then release the response. Focus should return
to Roadmap when the drawer closes, and the late response should leave it
closed. Ask the agent to verify the sequence in Chromium and attach a short
recording.

## Verify the implementation

Install [Maple Local](https://maple.dev/docs/local-mode/) before running the checks or committing. CI verifies the Linux archive for Maple 0.6.4. On macOS or Linux with Homebrew, run `brew install Makisuo/tap/maple`. The application itself can run without the inspector or a trace store.

```sh
pnpm exec playwright install chromium
pnpm check
```

Use a POSIX shell for the commands here. The [GitHub Actions workflow](.github/workflows/check.yml) runs the same gate on Linux for pull requests and pushes to `main`. It fails if automatic fixes change tracked files. The `main` branch requires a pull request and a passing GitHub Actions `check` job. No bypass is allowed.

### Review unused code

Run `pnpm audit:unused` after changing an entry point or retiring a test. The [audit](scripts/audit-unused.ts) uses the [same resolved imports](scripts/workspace-graph.ts) as the boundary checks. It groups unreachable modules by cycle and reports source files used only by tests, unreferenced named exports and dependencies with no detected use.

Review the reported roots first. Type references keep modules reachable. Namespace imports, lazy imports and re-exports protect all bindings. Check scripts, peers, Workbench discovery and external consumers before acting. Findings are advisory. A clean report cannot establish that a test adds value.

### Required feedback checks

The [workspace tests](tests/boundaries.test.ts) resolve Effect from each consumer and check its version, source and linked agent examples. When using an unfamiliar API, report the specific implementation and tests you consulted.

`pnpm check` includes `pnpm test:feedback`. Run either part alone while editing.

- [`pnpm test:maple`](scripts/check-maple.ts) starts an offline, disposable Maple store. It retrieves a successful rename and a stale rename by trace ID, verifies their SQLite children and rejects test titles in the results. The separate [export test](tests/rpc-cli.test.ts) inspects the raw payloads.
- [`pnpm test:devtools`](scripts/check-devtools.ts) opens the rename conflict in Chromium and reads the Effect UI DevTools log. It follows the failed reply to the Command and the original submission, then checks the retained draft in the Model and the browser. The check selects a free inspector port using `NOTES_INSPECTOR_PORT`.

Both checks start and stop their own services. Missing tools or evidence fail the check. When changing another action, reproduce that action too and report its trace or inspector evidence. Use only disposable data.

This maintained repository installs Lefthook during `pnpm install` through its approved build and `prepare` script. The [pre-commit hook](lefthook.yml) runs `pnpm check` and stages repairs on already staged paths. Review the staged diff and preserve unrelated edits. Stop and resolve any restoration conflict.

A new scaffold may already have hooks. Keep `allowBuilds.lefthook` set to `false` there and omit `prepare`. Run `pnpm exec lefthook install` only with authorization after confirming the Git root, checking `git config --get core.hooksPath` and inspecting existing hooks for conflicts.

`pnpm check` formats, runs type-aware lint with the Cloudflare preset and Effect diagnostics, checks strict application types, builds the web app and runs all tests. To check the enforcement itself, run the following commands.

```sh
pnpm exec vitest run --project node tests/boundaries.test.ts
pnpm test:lint
```

The [lint probes](scripts/test-lint.sh) run the same patched `pnpm lint:types` command without repairs on a temporary project. They require valid code to pass and check individual error codes for floating Effects, lost promises, missing services, hidden failures and unsafe assignments in source and tests. A separate example supplies a Layer inside an operation and must trigger the `strict-effect-provide` warning.

**Effect warnings**

`pnpm lint` prints the patched linter's diagnostics and applies fixes. After formatting,
`pnpm lint:warnings` checks the final source without writing. The shared Oxlint defaults
disable unstable and experimental API usage warnings. All reported Effect warnings
and lint errors fail the check.

Use `it.effect` from `@effect/vitest` for tests that run Effect programs. The runner provides a fresh scope and a test clock. Use `it.live` for real-time behavior such as RPC timeouts and Cluster restarts.

Run `pnpm --silent lint:types --format=json .` to review diagnostics by rule. For a Layer warning, identify who acquires and releases the resource. The [CLI](apps/cli/src/main.ts) scopes the platform to one invocation. The [Play tests](apps/web/src/NotesApp.test.ts) build a fresh host per test. The [RPC test](tests/rpc-cli.test.ts) shares one transport across separately scoped clients.

| Check                 | Evidence                                                                                                                                                          |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Core + Arbitrary      | Shared operations, invalid input, and schema-generated normalization properties through `@effect/vitest`.                                                         |
| Story                 | Message transitions reject duplicate submits and stale outcomes, including a retry at the same revision.                                                          |
| Scene                 | Rendered form eligibility follows Model state.                                                                                                                    |
| Play                  | Real Commands execute against controlled implementations of production contracts.                                                                                 |
| SQLite                | Shared memory and SQLite operations, v1 upgrade with history, rejection of unknown databases, competing writers, audit rollback and connection release.           |
| RPC + CLI + telemetry | Real hosts share a database. Checks cover title limits, conflicts, busy locks, startup failure, shutdown, OTLP parentage and title exclusion.                     |
| Chromium              | Actual UI → RPC → core → SQLite, including keyboard input, draft recovery, conflict, discard and [a lost reply followed by refresh](tests/notes.browser.test.ts). |

For a narrower loop use `pnpm exec vitest run --project node`, `pnpm exec vitest run --project browser`, `pnpm typecheck`, or `pnpm lint`. Browser tests use temporary files and loopback ports **44319–44320**; leave those ports free. Playwright browsers are installed separately from package installation.

The Effect UI inspector appears as a corner button during `pnpm dev`. It shows messages, Model changes, Commands, queries, and causal chains. Its local agent endpoint is **http://127.0.0.1:4775/mcp**; dispatch is disabled. Production builds do not include this development plugin.

## Inspect backend traces

Hosts use Effect's native OTLP/HTTP JSON exporter. The default endpoint is **http://127.0.0.1:4318/v1/traces**. Set `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` to a full traces URL to change it; this example does not read the generic OTLP endpoint or protocol variables. No hosted account or Maple SDK is required.

Use a full HTTP or HTTPS URL without credentials or a fragment. Storage spans expose bounded reason tags such as `LockTimeoutError` in `storage.reason`. The adapter keeps raw driver messages and row values out of the spans. [Loopback tests](tests/rpc-cli.test.ts) check the complete OTLP bodies for sample titles and verify success, error status and parentage. These tests cover export. To check retrieval, use [Maple Local](https://maple.dev/docs/local-mode/) with disposable data.

For manual inspection, start an offline in-memory instance on an unused loopback port.

```sh
MAPLE_TELEMETRY=off maple start --offline --in-memory --host 127.0.0.1 --port 14318
```

In a second terminal at the repository root, point both the exporter and the queries at that instance. If you changed ports, adjust `MAPLE_LOCAL_URL` to match.

```sh
export MAPLE_TELEMETRY=off MAPLE_LOCAL_URL=http://127.0.0.1:14318
export OTEL_EXPORTER_OTLP_TRACES_ENDPOINT="$MAPLE_LOCAL_URL/v1/traces"
workspace=$(mktemp -d)
export NOTES_DB="$workspace/notes.sqlite"
note=$(node apps/cli/src/main.ts create "Trace example")
id=$(node -p 'JSON.parse(process.argv[1]).id' "$note")
node apps/cli/src/main.ts rename "$id" 1 "Saved"
node apps/cli/src/main.ts rename "$id" 1 "Stale"
```

The last command should print `RevisionConflict` and exit with status 1. Run these queries to find the successful creation and failed rename.

```sh
maple traces --local --service stack-cli --since 15m --span-name notes.create
maple traces --local --service stack-cli --since 15m --span-name notes.rename --errors
```

Open the dashboard printed by Maple and follow each operation to its `sqlite.notes.*` child. For server traces, start `pnpm dev` from the configured terminal, perform an operation in the browser and filter by `stack-server`. Export runs once per second with a flush on normal scope shutdown. Stop both hosts and Maple with Ctrl-C, remove the temporary workspace and close the configured shell. The UI inspector is separate. This example exports neither browser traces nor OTLP logs or metrics.

## Pins and provenance

[The default pnpm catalog](pnpm-workspace.yaml) owns exact registry pins. Every consuming manifest references them with `catalog:` and links internal packages with `workspace:*`. Declare runtime imports in each workspace's dependencies. Declare local test and build tools in its devDependencies. Core, SQLite, web and the root integration tests each declare `@effect/vitest` and its `vitest` peer. Web's Vite config uses the host port helper and Effect UI DevTools, whose Node server needs the optional `@effect/platform-node` peer. These stay outside browser runtime dependencies.

The root owns workspace commands and integration tests, so its tools and test imports are development dependencies. Both the root dev launcher and web build use Vite. The [checker](tests/boundaries.ts) parses TypeScript and JavaScript imports, re-exports, literal dynamic imports and direct `require` calls, including tests and configs. Use explicit file extensions and literal module paths. It resolves packages from each importer and follows workspace files without running them. Runtime code cannot depend on a development entry.

Web cases, tests and fixtures cannot reach [the live HTTP adapter](apps/web/src/http.ts) or import Node built-ins or the Node platform package. Root integration tests can exercise the real transport. The shared RPC declarations can import only the `Rpc` and `RpcGroup` runtime bindings from `effect/rpc`. This graph stops at external packages and cannot detect arbitrary side effects such as direct calls to global `fetch`. Keep the browser and integration checks.

The tested cohort uses **4.2.2** for Effect, the Node platform, SQLite, UI DevTools and `@effect/vitest`. The tools are `@effect/tsgo` **0.78.0**, TSRS **7.1.0-rc.3**, TypeScript **7.0.2**, Oxlint **1.97.0**, `@cloudflare/oxlint-config` **0.3.0**, and Oxfmt **0.83.0**. TSRS is an explicit prerelease exception. This version of `@effect/tsgo` supports Oxlint through 1.97.0 and TSRS through 7.1.0-rc.3. Check its supported versions before upgrading and use the patched runner via `pnpm lint`. Keep the lockfile and revalidate the cohort together when upgrading.

The root [Oxlint config](oxlint.config.ts) extends [Cloudflare's preset](https://github.com/cloudflare/oxlint-config) and the Effect preset. Check coverage follows those packages and the repository's explicit rules. The retired vendored plugin and its provenance are available in Git history.

### Reuse the tooling defaults

The root configs consume [tooling/defaults](tooling/defaults) directly. From a clean Git checkout run `pnpm export:defaults ../stack-defaults` with a **new** destination. This produces a portable directory with the MIT license and `versions.json` recording the exact Git revision, Node, pnpm and external pins across all workspace manifests. Runtime packages appear in `dependencies` even when also used in development. Development-only packages appear in `devDependencies`. This manifest is a compatibility reference. Install only the tools and providers your project uses and commit your own lockfile. Refresh by exporting a new directory, reviewing the diff and replacing the snapshot together.

- Extend the exported `tsconfig.json`. Set local files, libraries and environment types in the consuming project.
- Import the default exports from `oxlint.ts` and `oxfmt.ts` in the corresponding root configs. Follow this repo's wrappers to append local exclusions. Install `@cloudflare/oxlint-config`, `@effect/tsgo`, `oxlint`, `oxfmt`, `tsrs` and `typescript` at the recorded versions in that project. Keep its lint command aligned with the TSRS pin.
- Spread `testDefaults` from `vitest.ts` into the Node project's Vitest `test` object. Declare `vitest` and `@effect/vitest` in the `devDependencies` of each package that runs Effect tests. Keep browser settings, test selection, workspace paths, scripts and hooks local.
- For a private workspace, install the recorded `@changesets/cli` and copy `changeset.json` to `.changeset/config.json`. Match `baseBranch` to your integration branch. This config versions private packages without tagging or committing.

After committing a tooling change, run `pnpm test:defaults` from a clean checkout. This separate integration check installs a temporary Node-only consumer outside Mono and exercises formatting, type-aware lint, strict type checking, Effect Vitest and a private Changesets version bump. It requires package registry access or a populated cache.

## Package versioning

Use [Changesets](.changeset/README.md) to record version bumps and generate changelogs for the private workspace packages.

## License

[MIT](LICENSE) © 2026 Urban Faubion.
