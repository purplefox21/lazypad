#!/bin/sh
# Every test file at the same time: each uses its own port and temporary HOME. Prints failures only.
cd "$(dirname "$0")/.." || exit 1
out=$(mktemp -d); fail=0; pids=""
for f in test/*.test.js; do node --test --test-timeout=60000 --test-reporter=tap "$f" > "$out/$(basename "$f").log" 2>&1 & pids="$pids $!"; done
for p in $pids; do wait "$p" || fail=1; done
for l in "$out"/*.log; do echo "$(basename "$l" .log) $(grep -E '^# (pass|fail) ' "$l" | tr '\n' ' ')"; grep -E -A12 '^ *not ok' "$l" | grep -vE 'duration_ms|^--|type:|\.\.\.$' | head -40; done
rm -rf "$out"; exit $fail
