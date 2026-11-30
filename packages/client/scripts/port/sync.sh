#!/bin/bash
# Regenerates packages/client/src from t3code (pingdotgg/t3code @ f0a25747). Rerun after changing roots.json.
#   T3CODE=~/t3code packages/client/scripts/port/sync.sh
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
CLIENT="$(cd "$HERE/../.." && pwd)"
T3CODE="${T3CODE:-$HOME/t3code}"
WORK="${TMPDIR:-/tmp}/tock-t3-port"
[ "$(git -C "$T3CODE" rev-parse --short=8 HEAD)" = "f0a25747" ] || { echo "t3code must be at f0a25747"; exit 1; }
mkdir -p "$WORK"
[ -d "$WORK/node_modules/typescript" ] || (cd "$WORK" && echo '{"private":true,"type":"module","dependencies":{"effect":"4.1.5","typescript":"5.9.3"}}' > package.json && npm install --silent)
rm -rf "$WORK/contracts" && cp -r "$T3CODE/packages/contracts/src" "$WORK/contracts"
cp "$HERE"/port.mjs "$HERE"/gen-contracts.mjs "$WORK"/
cd "$CLIENT/src"
find . -mindepth 1 -maxdepth 1 ! -name tock ! -name stubs ! -name i18n.ts -exec rm -rf {} +
cd "$WORK"
T3CODE="$T3CODE" OUT="$CLIENT/src" node port.mjs "$HERE/roots.json" > "$WORK/port-report.txt"
T3CODE="$T3CODE" OUT="$CLIENT/src" node gen-contracts.mjs
grep -E "UNKNOWN|EMPTY" "$WORK/port-report.txt" || true
echo "report: $WORK/port-report.txt"
