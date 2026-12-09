# Integration record

Bootstrapped December 9, 2026 from the Stack's local immutable anti-slop snapshot. Production rule source is unchanged from that snapshot. Its historical `UPSTREAM.md` records the original 1.78.0 integration; this repository tests it with matching Oxlint and `@oxlint/plugins` 1.95.0. Root configuration and scenario tests are owned by this reference repository. The former installer was not copied because this is the canonical source location.

The Effect wrapper 0.74.2 supports TSRS 7.1.0-beta.tsrs6 and Oxlint 1.95.0. This reference adopts the explicit Stack compatibility exception for that cohort. Revalidate peers and the published support table before upgrading; do not silently fall back to another checker.
