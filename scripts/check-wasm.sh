#!/usr/bin/env bash
# Rebuild the contracts and check the result matches wasm/, the code the demo deploys, byte for byte.
set -euo pipefail
out=$(mktemp -d)
stellar contract build --out-dir "$out" >/dev/null 2>&1
status=0
for f in wasm/*.wasm; do
  if cmp -s "$f" "$out/$(basename "$f")"; then echo "same: $f"; else echo "DIFFERS: $f"; status=1; fi
done
exit $status
