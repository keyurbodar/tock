---
name: verify
description: "Launch, doctor, drive, and visually prove Tock (SolidJS web app + Cloudflare Worker Durable Object) with agent-browser in dark and light modes. Use whenever verifying UI, generative Surfaces, EvilCharts, Pele Mermaid diagrams, Rough.js sketches, html_preview/html_render visuals, or airy streaming."
---

# Verify Tock

This skill drives the real Tock web app served by a local Cloudflare Worker (`wrangler dev`) using `agent-browser` (never Playwright), capturing screenshots and DOM/state assertions in both dark and light modes.

## 1. Launch

Build the web bundle first so `wrangler dev` serves the exact assets under test, then start an isolated `wrangler dev` instance with its own temp Durable Object SQLite directory. Persist PID and temp paths to `$TOCK_VERIFY_EVIDENCE/run.env` so Doctor and Cleanup work from any fresh shell.

```bash
export PATH="$HOME/.bun/bin:$PATH"
export TOCK_VERIFY_PORT="${TOCK_VERIFY_PORT:-8787}"
export TOCK_VERIFY_STATE="/tmp/tock-verify-state-$$"
export TOCK_VERIFY_EVIDENCE="${TOCK_VERIFY_EVIDENCE:-/tmp/tock-verify-evidence}"
mkdir -p "$TOCK_VERIFY_EVIDENCE"
rm -rf "$TOCK_VERIFY_STATE"

bun run build

# Live model mode requires TOCK_OPENCODE_API_KEY; omit --var TOCK_MODEL to run deterministic tock/demo without secrets.
MODEL_ARGS=()
if [ -n "${TOCK_OPENCODE_API_KEY:-}" ]; then
  MODEL_ARGS=(--var "TOCK_MODEL:opencode-go/muse-spark-1.3-contributor")
fi

setsid bunx --cwd apps/server wrangler dev \
  --port "$TOCK_VERIFY_PORT" \
  --persist-to "$TOCK_VERIFY_STATE" \
  --var DEV_ALLOW_ANON:1 \
  --var VAULT_MASTER_KEY:dev-verify-master-key-32bytes-ok \
  "${MODEL_ARGS[@]}" \
  > "$TOCK_VERIFY_EVIDENCE/wrangler.log" 2>&1 < /dev/null &
TOCK_VERIFY_PID=$!
printf 'TOCK_VERIFY_PORT=%q\nTOCK_VERIFY_PID=%q\nTOCK_VERIFY_STATE=%q\nTOCK_VERIFY_EVIDENCE=%q\n' \
  "$TOCK_VERIFY_PORT" "$TOCK_VERIFY_PID" "$TOCK_VERIFY_STATE" "$TOCK_VERIFY_EVIDENCE" \
  > "$TOCK_VERIFY_EVIDENCE/run.env"
```

Wait until `Ready on http://localhost:${TOCK_VERIFY_PORT}` appears in `$TOCK_VERIFY_EVIDENCE/wrangler.log` AND HTTP 200 answers on `/api/providers`.

If running in live model mode (`TOCK_OPENCODE_API_KEY` set; never commit API keys to git):

```bash
source "$TOCK_VERIFY_EVIDENCE/run.env"
[ -n "${TOCK_OPENCODE_API_KEY:-}" ] || { echo "TOCK_OPENCODE_API_KEY unset: running in deterministic tock/demo mode"; exit 0; }
curl -fsS -X POST "http://localhost:${TOCK_VERIFY_PORT}/api/providers/opencode-go/credential" \
  -H 'content-type: application/json' \
  -d "{\"apiKey\":\"${TOCK_OPENCODE_API_KEY}\"}"
```

## 2. Doctor

Run this strictly read-only check before driving any journey. If any check fails, stop and fix startup first:

```bash
source "${TOCK_VERIFY_EVIDENCE:-/tmp/tock-verify-evidence}/run.env"
lsof -ti "tcp:${TOCK_VERIFY_PORT}" >/dev/null
curl -fsS "http://localhost:${TOCK_VERIFY_PORT}/" | grep -q '<div id="app">'
curl -fsS "http://localhost:${TOCK_VERIFY_PORT}/vendor/rough.js" | head -c 64 | grep -q "rough"
curl -fsS "http://localhost:${TOCK_VERIFY_PORT}/api/providers" | grep -q '"providers"'
```

Doctor passes only when:
- Port `${TOCK_VERIFY_PORT}` is listening
- `/` serves `<div id="app">`
- `/vendor/rough.js` serves the local Rough.js bundle
- `/api/providers` returns valid JSON (and `"configured":true` for `opencode-go` when using live model mode)

## 3. Drive

Always export `TMPDIR=/tmp XDG_RUNTIME_DIR=/tmp` (Linux Chromium Unix socket path limit) and start a clean `agent-browser` session with `--args "--no-sandbox"`:

```bash
export PATH="$HOME/.bun/bin:$PATH"
export TMPDIR=/tmp XDG_RUNTIME_DIR=/tmp
source "${TOCK_VERIFY_EVIDENCE:-/tmp/tock-verify-evidence}/run.env"
rm -rf /tmp/ab-tock-verify
agent-browser --session tock-verify --profile /tmp/ab-tock-verify --args "--no-sandbox" open "http://localhost:${TOCK_VERIFY_PORT}"
agent-browser --session tock-verify set viewport 1280 900
agent-browser --session tock-verify wait --load networkidle
agent-browser --session tock-verify errors
```

Use stable handles and user-level actions:
- Start a new chat: `button[aria-label="New channel"]`
- Fill composer: click `[contenteditable="true"]` and `agent-browser type` real keystrokes (for multi-paragraph prompts with quotes/newlines, `window.dispatchEvent(new CustomEvent('tock:composer-fill', { detail: promptText }))` is the documented fallback)
- Submit message: `[aria-label="Send"]`
- Timeline rows: `[data-timeline-row-kind]` (`message`, `turn-fold`, `sent-message`, `html-render`, `thinking`, `working`, `work-live`)
- Surface cards: `[data-surface-id]`, `[data-surface-chart]`, `[data-surface-sketch]`
- Pele Mermaid diagrams: `[data-pele-diagram]` (`data-sketch="true"` when Rough.js sketch mode is active)
- HTML visual frames: `iframe[src*="/api/visuals/"]`
- Airy streaming word spans: `.tk-wd` (present while streaming, `0` after fresh reload)
- Toggle theme: `document.documentElement.classList.add('dark')` / `.remove('dark')`

See [features/README.md](./features/README.md) for the mapped journeys and exact observable assertions.

## 4. Evidence

Every verification run saves proof artifacts to `$TOCK_VERIFY_EVIDENCE` (outside temp state so cleanup never deletes them):
- Dark and light PNG screenshots for every exercised feature, inspected directly (never assumed).
- JSON DOM/state snapshot verifying SVG fills, palette switches, `iframe` URL/height/CSP, `.tk-pele` rendering, Rough.js `<g data-rough-gen>` / `[data-surface-sketch]` elements, and zero console/page errors.
- Persistence proof: reload the thread URL cleanly and assert cards/visuals restore from the Durable Object with `wd === 0`.

## 5. Cleanup

Kill only the process group launched by this verification run, close the `agent-browser` session, and delete only temp runtime dirs. Never delete `$TOCK_VERIFY_EVIDENCE`:

```bash
export PATH="$HOME/.bun/bin:$PATH"
export TMPDIR=/tmp XDG_RUNTIME_DIR=/tmp
source "${TOCK_VERIFY_EVIDENCE:-/tmp/tock-verify-evidence}/run.env"
agent-browser --session tock-verify close 2>/dev/null || true
[ -n "${TOCK_VERIFY_PID:-}" ] && kill -- "-${TOCK_VERIFY_PID}" 2>/dev/null || true
rm -rf "${TOCK_VERIFY_STATE:-}" /tmp/ab-tock-verify
ls -lh "$TOCK_VERIFY_EVIDENCE"/*.png
```
