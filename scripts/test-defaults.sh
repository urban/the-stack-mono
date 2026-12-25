#!/bin/sh
set -eu

if [ "$#" -gt 1 ]; then
  echo "Usage: pnpm test:defaults [path-to-stack-setup]" >&2
  exit 1
fi

if [ "$#" -eq 1 ]; then
  assets=$1/assets/defaults
  for file in LICENSE versions.json tsconfig.json oxfmt.ts.txt oxlint.ts.txt vitest.ts.txt; do
    diff -u "$assets/$file" "tooling/defaults/${file%.txt}"
  done
fi

# Mono versions its private packages. Exercise only the temporary workspace.
cli="$PWD/node_modules/.bin/changeset"
consumer=$(mktemp -d "${TMPDIR:-/tmp}/notes-version.XXXXXXXX")
trap 'rm -rf "$consumer"' EXIT
mkdir -p "$consumer/.changeset" "$consumer/packages/example"
cp .changeset/config.json "$consumer/.changeset/config.json"
cd "$consumer"
echo '{"name":"fixture","private":true,"version":"0.0.0"}' > package.json
echo 'packages: ["packages/*"]' > pnpm-workspace.yaml
echo '{"name":"example","version":"1.0.0","private":true}' > packages/example/package.json
cat > .changeset/private.md <<'MD'
---
"example": patch
---

Check private package versioning.
MD
"$cli" version
node --input-type=module <<'JS'
import assert from "node:assert/strict";
import pkg from "./packages/example/package.json" with { type: "json" };
assert.equal(pkg.version, "1.0.1");
assert.equal(pkg.private, true);
JS
