# Canonical Stack anti-slop rules

This is the canonical copy used by the reference application. Source and licenses originate from the immutable upstream snapshot recorded in `UPSTREAM.md`; the private repository's earlier copy is historical input. Documentation explains policy rather than maintaining another runtime snapshot.

Root `oxlint.config.ts` enables all 18 generic and five Effect-specific rules at error, plus `oxc/no-accumulating-spread`. The real gate uses compatible `@oxlint/plugins`/Oxlint 1.95.0 and the tested Effect-patched TSRS toolchain. Source formatting is preserved; its separate tsconfig checks the vendor source.

Rule scenarios in `tests/` execute Oxlint against isolated valid/invalid source. The application gate exercises type-aware analysis and the Effect diagnostics as well. AST rules do not prove arbitrary semantic equivalence or behavioral correctness.
