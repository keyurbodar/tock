#!/bin/bash
# Regenerates packages/client/src from t3code (pingdotgg/t3code @ f0a25747). Rerun after changing roots.json.
#
# Pinned ahead of the pin, kept out of the sync by roots.json keep[]: src/turnFoldReplies.ts,
# src/turnFoldReplies.test.ts and src/shared/orchestrationV2Timeline.ts come from pingdotgg/t3code#47146 at
# head b0e8b913aa6b88a5f0aafaf1a2db75ea1d1d40f0, so a re-run must not regenerate them from f0a25747.
# Phase M (mutation testing) cut dead code from and added tests to the other keep[] files; a re-run keeps them too.
#   T3CODE=~/t3code packages/client/scripts/port/sync.sh
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
CLIENT="$(cd "$HERE/../.." && pwd)"
T3CODE="${T3CODE:-$HOME/t3code}"
WORK="${TMPDIR:-/tmp}/kiko-t3-port"
[ "$(git -C "$T3CODE" rev-parse --short=8 HEAD)" = "f0a25747" ] || { echo "t3code must be at f0a25747"; exit 1; }
mkdir -p "$WORK"
[ -d "$WORK/node_modules/typescript" ] || (cd "$WORK" && echo '{"private":true,"type":"module","dependencies":{"effect":"4.1.5","typescript":"5.9.3"}}' > package.json && npm install --silent)
rm -rf "$WORK/contracts" && cp -r "$T3CODE/packages/contracts/src" "$WORK/contracts"
cp "$HERE"/port.mjs "$HERE"/gen-contracts.mjs "$WORK"/
# Remove what the last run generated (generated.txt); hand-written files (tock/, stubs/, chat/, i18n.ts) stay.
if [ -f "$HERE/generated.txt" ]; then (cd "$CLIENT" && xargs rm -f < "$HERE/generated.txt"); fi
cd "$WORK"
T3CODE="$T3CODE" OUT="$CLIENT/src" node port.mjs "$HERE/roots.json" > "$WORK/port-report.txt"
T3CODE="$T3CODE" OUT="$CLIENT/src" node gen-contracts.mjs
{ sed -n 's/^\(FULL\|PICK\) .* -> \([^ ]*\).*/src\/\2/p' "$WORK/port-report.txt"; echo src/contracts/index.ts; } | sort > "$HERE/generated.txt"
grep -E "UNKNOWN|EMPTY" "$WORK/port-report.txt" || true
echo "report: $WORK/port-report.txt"
