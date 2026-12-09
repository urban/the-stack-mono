# Verification record

Verified December 9, 2026 on macOS arm64 with Node 26.13.0 and pnpm 12.18.0.

- `pnpm check`: formatting, real Effect-patched type-aware lint, strict application and canonical vendor type checks, browser build, and **39 passing tests across eight files**.
- Fresh temporary checkout without `node_modules`, generated assets, or application data: `pnpm install --frozen-lockfile`, `pnpm exec playwright install chromium`, and `pnpm check` all passed. Lefthook installed its pre-commit gate.
- `pnpm dev`: local backend, browser UI, and Effect UI inspector started. Manual browser create/rename succeeded; desktop and 390px layouts were inspected, with no page errors. The inspector showed real Message, Command, Query, and causal-chain entries.
- Maple Local **0.6.4**, using a temporary official release bundle verified against its release SHA-256, accepted this application's native OTLP/HTTP JSON. Local CLI queries returned both `stack-cli` and `stack-server` traces. A retrieved server trace contained `notes.rename` and its `sqlite.notes.rename` child. Maple's own telemetry was disabled during this check; no global installation was made.
- The automated cross-host test separately verifies decoded OTLP payloads, failed conflict spans, and core/storage parent relationships. Effect exports successful spans with OTLP status Unset (0), and failed operations with Error (2).
- Canonical anti-slop production `src/` was compared with the recorded immutable Stack input and is unchanged. Twenty-three individual rule rejection/acceptance scenarios passed through actual Oxlint.

This records local development readiness. No remote repository, deployment, Linux check, distributed browser tracing, or OTLP log/metric export was verified. See the README for the runnable scope and commands.
