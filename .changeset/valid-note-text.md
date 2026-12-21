---
"@repo/core": patch
"@repo/web": patch
---

Reject unpaired UTF-16 surrogates in note IDs and accepted titles so a stored note matches what the user submitted. The editor and core operations explain when a title contains invalid Unicode.
