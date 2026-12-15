---
"@stack/core": patch
"@stack/web": patch
---

Replace the shared `NotesError` schema with operation-specific RPC failures. Preserve transport errors in the browser client.
