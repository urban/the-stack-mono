---
"@repo/core": minor
"@repo/db-sqlite": minor
"@repo/host": minor
"@repo/web": patch
"@repo/cli": patch
"@repo/server": patch
---

Separate the Notes specification from operation bodies and require checked IDs, revisions and accepted titles. TypeScript callers now construct branded inputs. Valid wire values and the Notes database layout stay unchanged. Add an optional Effect Cluster harness for durable human review.
