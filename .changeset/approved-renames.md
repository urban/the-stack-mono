---
"@repo/core": minor
"@repo/db-sqlite": minor
"@repo/host": minor
---

Run a human-approved Notes rename through the optional Cluster workflow. The host now supplies a directory and a current permission check. Separate decision acceptance from delivery and reconcile interrupted writes using a receipt committed with the note and its history event. Earlier observation-only approvals cannot authorize a rename. Cluster persistence failures return a sanitized `StorageFailure`.
