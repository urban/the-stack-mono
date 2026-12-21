---
"@repo/cli": patch
"@repo/server": patch
"@repo/host": minor
"@repo/db-sqlite": patch
---

Validate local configuration and migration history before running Notes commands or listening for RPC. Bound request size and active handlers, keep CLI output machine-readable and record storage failure categories without exposing titles. Host consumers now supply environment settings to the shared layer and decode local configuration as an Effect.
