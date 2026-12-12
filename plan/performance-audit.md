# Kiko / Yuki: why it hangs, why it is slow, and the plan (v2)

Date: 2026-12-11. Scope:
- web app: `apps/web-react`
- control-plane Worker behind app.kiko.works: `apps/control-plane`
- per-user backend Worker and Durable Object: `apps/server`
- shared packages
- the Cloudflare account and zone

v2 adds these to v1:
- a failure-mode catalog for "it never loads", with new users first
- a static hang-risk scanner run over the whole codebase
- a line-by-line comparison with t3code (`pingdotgg/t3code` @ `684a53a7`)
- an Effect v4 review against the canonical repo (`Effect-TS/effect` main @ `0029d51`, `LLMS.md`) and your Effect v4 playbook
- the decisions you made, built into the plan

**Decisions built in:**
- Icons: keep hugeicons and duetoicons, and replace lucide with hugeicons (71 distinct lucide icons across 75 files).
- Code highlighting: keep sugar-high and remove shiki.
- Headless UI: keep Base UI, and remove Radix and cmdk.

## 0. What is in production

- app.kiko.works is served by the Worker `kiko-app` (`apps/control-plane` plus the `apps/web-react` build). Sign-in is Clerk. A D1 database `kiko-auth` in **WEUR** maps each Clerk user to their backend.
- Each user's backend is a Worker in **their own Cloudflare account** at `kiko.<subdomain>.workers.dev`. The browser reaches it cross-origin, with CORS and Bearer access keys.
- The live code is the local, unpushed branch `t3/tock-duet-hark-architecture-audit` (`ccb4f346`, 261 commits ahead of `main`). Every file path below refers to that commit.
- Production is deployed every 5–10 minutes from an agent worktree, without the repo's checks.

```mermaid
flowchart LR
  B[Browser SPA] -->|HTML + every uncached chunk run the Worker first| CP[kiko-app Worker<br/>app.kiko.works]
  B -->|clerk-js + bot-protection probes| CL[clerk.kiko.works / *.protect.clerk.com]
  B -->|Clerk JWT| CP --> D1[(D1 kiko-auth, WEUR)]
  B -->|CORS + Bearer: ws-ticket, then WebSocket| UW[User Worker on *.workers.dev<br/>11.6 MB bundle]
  UW --> DO[(TockDO, SQLite)] --> MCP[every MCP server, reconnected on each wake]
```

## 1. Verdict

"Hangs at loading" and "doesn't load at all" are not mostly a speed problem. The app has about a dozen **structural failure modes in which it stalls with no way out**. They multiply across user state (new or returning, signed in or not, stale local data), network conditions (blocked third-party script, DNS, slow mobile), browser, and deploy timing. That produces thousands of concrete scenarios, but they come from the 12 causes in §2.1. Fixing those 12 removes whole classes of hangs rather than trimming milliseconds.

The speed problems from v1 still hold, and they make each failure mode last longer:
- 571 KB brotli of JS at boot, and the repo's own budget fails at 699.6 KB gzip against 340 KB.
- A 947 KB font is preloaded.
- Shiki loads eagerly because of a `manualChunks` bug.
- Boot is gated on Clerk and the control plane, which run in series.
- Uncached chunks cost 180–770 ms because they run the Worker first.
- Every deploy breaks lazy chunk loading in tabs that are already open.
- The backend is 11.6 MB, and every Durable Object wake blocks all traffic until startup finishes.

## 2. Why the app hangs or never loads

### 2.1 The 12 structural causes

Status: **Measured** = reproduced live or read from production telemetry. **Mechanism** = the code path and the platform behaviour are confirmed, but how often it happens has not been measured. **Code** = found by reading code.

| # | Cause | Who hits it | Evidence | Status |
|---|---|---|---|---|
| H1 | **A new user's backend can be unreachable for up to 30 minutes because of cached "not found" DNS answers.** The backend is `kiko.<new-subdomain>.workers.dev`. `workers.dev` caches NXDOMAIN answers for 1800 s (SOA minimum, checked with `dig`). If the browser or its DNS resolver asks before Cloudflare has propagated a brand-new account subdomain, the "not found" answer sticks. The connect path skips the health poll (`skipHealthPoll: true`, `control-plane/src/index.ts:508`) and hands the origin to the browser immediately. | New users whose Cloudflare account had no workers.dev subdomain | `dig SOA workers.dev` → `… 1800`; `cf-deployer.ts`; commit `c11b8378` ("handle workers.dev subdomain propagation lag") | Mechanism |
| H2 | **The connect-and-deploy request can end in a state the user cannot retry from.** `POST /api/control/cloudflare/connect` does the OAuth exchange, account probe, bundle load, an 11.6 MB script PUT, route enablement and the D1 write in **one** request. Production telemetry shows it takes **14.5–18.4 s**. The browser aborts at **35 s** (`controlPlaneFetch` default), while the server allows **120 s** for the PUT alone (`SCRIPT_PUT_TIMEOUT_MS`). The PKCE verifier is deleted before the request (`consumePkceGrant`, `cloudflare-onboarding.ts:308`), and the OAuth code is single-use, so a retry fails with "Missing PKCE verifier" or `invalid_grant`. When the browser disconnects, the Worker can be cancelled mid-deploy, leaving a script uploaded but no D1 row. | New users on slow uplinks, or during slow Cloudflare API periods | `deploy_events` (connect 18,413 ms and 14,475 ms); code | Measured (duration) + Code |
| H3 | **If Clerk is blocked, the screen offers sign-in buttons that cannot work.** With `clerk.kiko.works` blocked (ad blocker, corporate DNS or firewall), the onboarding card shows "Continue with Google" and "Continue with email", which do nothing. The browser retries `clerk.browser.js` and the user sees no error. t3code checks `useClerk().status === "error"` and offers a reload. | Ad blockers, corporate networks, some countries | Playwright with Clerk blocked: same text at 1.5 s, 4 s and 9 s; 5+ failed `clerk.browser.js` loads | Measured |
| H4 | **Signed-out tabs reconnect in a loop forever.** With a leftover backend config in localStorage and no Clerk session, `main.tsx` starts the live backend **before** Clerk answers. That is a pre-auth connection with the previous user's key. When the auth bridge clears the config, the WebSocket URL falls back to same-origin `wss://app.kiko.works/ws`. That path is the SPA, so it answers `200` with HTML, and `probeUnauthorized` reads the HTML 200 as "not unauthorized". The supervisor then retries every ≤8 s for as long as the tab stays open. | Signed-out or expired users on a shared browser; anyone who signed out | Measured **11** `/api/v1/auth` hits per minute plus repeated `/ws` handshakes failing with "Unexpected response code: 200" | Measured |
| H5 | **Backend connection failures are retried forever without telling the user why.** `makeCrossOriginSocketLayer` swallows ticket-fetch failures (`.catch(() => null)`) and then dials without a ticket. DNS failures, CORS 403s (for example from an origin not in `ALLOWED_ORIGINS`, which is fixed at deploy time to `https://app.kiko.works,http://localhost:8851` while Vite dev serves on **5174**) and expired keys all collapse into `closed` → retry. A real `unauthorized` stops the supervisor until something forces it (`rpc.ts:457`). | Anyone whose backend is unreachable or misconfigured | `rpc.ts:620-640`, `cf-deployer` `allowedOrigins`, `vite.config.ts` port 5174 | Code |
| H6 | **The Durable Object handles nothing until its whole startup finishes.** agents `Lifecycle.start()` runs capability start (scheduler, harness `Harness.open`, `MCPClientManager.onStart`, which restores every MCP server) and then `TockDO.onStart`, all inside `ctx.blockConcurrencyWhile`. `onStart` awaits `seedCredentials` → `busySessions` → `reconcileRoutineSessions` → `restoreSubscribedWatches` one after another. During that time no WebSocket message, RPC or alarm runs. This happens on **every wake from hibernation**. If startup throws, the status resets and the next request reruns all of it. If it exceeds the 30 s `blockConcurrencyWhile` limit, the object is reset. | Every returning user after the DO has been idle | `agents/dist/lifecycle-*.js:1401-1419`; `do/index.ts:298-309, 366, 397` | Code |
| H7 | **Old iOS and Safari show a blank page.** The boot chunk `Schema-*.js` (Effect) contains the regex literal `/\+\|(?<![a-z\d])-\|…/i`. A lookbehind in a literal is a parse-time `SyntaxError` before Safari 16.4, so the whole boot graph fails. The user sees the inline splash, then after 10 s the watchdog's "taking a while" message, and reloading fails the same way. The build target is `es2024` with no browser floor. t3code pins `["chrome111","edge111","firefox114","safari16.4","ios16.4"]`. | iOS 16.0–16.3 and older Safari | grep of the built chunk; `vite.config.ts` `target: "es2024"` | Code |
| H8 | **A failed boot chunk leaves a blank page.** A boot chunk that fails to download (flaky mobile network, or a deploy between the HTML and its chunks) rejects the module graph, so `main.tsx` never runs and `showBootError` never fires. The only exit is the 10 s watchdog's Reload button. | Flaky mobile networks; anyone loading during a deploy | `index.html` watchdog; `main.tsx` structure | Code |
| H9 | **Every deploy breaks lazy chunks in tabs that are open.** Each deploy removes the previous build's `/assets`, and deploys happen every 5–10 minutes. The 01:26 entry `index-BoY_l7We.js` returned 404 a few minutes later, after the 01:31 deploy. The next lazy import fails and forces a full reload, which is a cold boot. The reload guard is a 20 s window (`lazyWithRetry.ts`); t3code keys its guard to the build id. | Everyone with an open tab | Live 404; `lazyWithRetry.ts` | Measured |
| H10 | **Returning users wait behind Clerk and a cross-continent control-plane call.** Until Clerk loads, a splash shows. After 3.5 s the **signed-out onboarding** appears for a signed-in user (`authTimedOut` → `needsOnboarding`, because `isSignedIn` is false while Clerk is loading), and it flips to the app once Clerk loads. Then `backendSyncing` keeps a splash up until `/api/control/backend` answers (D1 in WEUR, up to a 35 s timeout). This happens on every boot, even though the backend config and hot snapshot are already in localStorage. | All returning users | `router.tsx:131-151`, `lib/clerk.tsx:183` | Code + Measured (Clerk timing) |
| H11 | **Every cold open resends the whole thread.** After the DO was evicted, `chat.subscribe` sends the entire transcript (`harness.session().messages()`, `do/stream.ts:690`), tool bodies included, as one frame. The browser then JSON-parses it on the main thread. t3code enforces bounded windows and "no raw tool bodies on thread snapshots" in CI. | Users with long threads | Code | Code |
| H12 | **Small things that add up.** The boot snapshot hydrates the wrong thread: `/^\/t\//` versus the `/c/$id` routes (`app-store.ts:1536`). Clerk bot protection probes **non-standard ports** (8443, 18443, 2082, 992, measured), which corporate firewalls often drop silently. `isLegacyDoConflict` **deletes** a user's existing Worker before redeploying (`cf-deployer.ts`), a data-loss path. | Various | Measured and code | Mixed |

### 2.2 Scenario matrix

Each row is a concrete situation. "Exit" means the user can recover without developer tools or clearing site data.

| Stage | Scenario | What happens today | Exit? | Fix |
|---|---|---|---|---|
| Edge | Cold isolate serves `/` | 400–426 ms TTFB, because `/` runs the Worker first only for the HTTPS redirect | yes | P0.4 |
| Edge | Chunk not yet in edge cache | 180–770 ms per chunk through the Worker | yes | P0.4 |
| Edge | Deploy during a session | old chunk 404s, forced reload, full cold boot | reload | P0.5 |
| Boot | iOS/Safari < 16.4 | `SyntaxError` in a boot chunk, blank page, "taking a while" at 10 s | **no** | P0.6 |
| Boot | A boot chunk fails to download | module graph rejects, blank page until the 10 s watchdog | reload | P0.7 |
| Boot | 1.6 Mbps phone | 1.75 MB of preloads (926 KB font, 255 KB shiki) compete with app JS; LCP 6.7 s while signed out | slow | P0.1–0.3 |
| Clerk | `clerk.kiko.works` blocked | sign-in buttons that do nothing, no message | **no** | P0.8 |
| Clerk | Clerk slow (>3.5 s) | a signed-in user sees the signed-out onboarding until Clerk arrives | confusing | P1.1 |
| Clerk | Firewall drops ports 8443/18443/2082/992 | bot-protection probes hang; sign-in is slow or blocked | maybe | P0.8 |
| Control plane | `/api/control/backend` slow | splash for up to 35 s on **every** boot | wait | P1.1 |
| Control plane | Clerk JWKS fetch fails | 503 `clerk_jwks_unavailable`; the bridge fails open with the cached config | yes | — |
| Connect | Normal connect | one request of 14.5–18.4 s with a spinner | wait | P0.9 |
| Connect | Connect takes longer than 35 s | browser aborts after the PKCE verifier and code are spent; the retry fails | **no** (restart OAuth) | P0.9 |
| Connect | Tab closed or reloaded mid-deploy | the Worker may be cancelled; script uploaded but no D1 row | partial | P0.9 |
| Connect | Several Cloudflare accounts | `choose_account`, then subdomain registration and deploy, another 10–20 s | wait | P0.9 |
| Connect | Account has an older Worker with another DO class | the existing Worker is **deleted** and redeployed | data loss | P0.10 |
| DNS | Brand-new account subdomain | browser NXDOMAIN cached up to 30 min; RPC retries silently | **no** | P0.11 |
| CORS | Opened from a preview URL, custom domain or `localhost:5174` | preflight 403; silent retries forever | **no** | P0.12 |
| WS | Ticket POST fails | swallowed; dials without a ticket; rejected; retries forever | **no** | P0.12 |
| WS | Signed out with a stale config | pre-auth connect, then an endless `app.kiko.works/ws` loop (11 probes/min measured) | n/a (background waste) | P0.13 |
| WS | Real 401 (key rotated) | supervisor stops; UI waits on "connecting" unless something forces a reconnect | partial | P0.12 |
| DO | Wake after hibernation | `blockConcurrencyWhile` over all startup; every request queues | wait | P2.2 |
| DO | `onStart` throws | every request reruns startup and fails | **no** | P2.2 |
| DO | Startup > 30 s | object reset, then a retry storm | **no** | P2.2 |
| DO | Many MCP servers configured | all reconnect on every wake; `io_tasks_prevent_eviction` keeps the DO awake | yes (cost) | P2.3 |
| Data | Open a long thread after eviction | whole transcript in one frame, parsed on the main thread, which janks | slow | P2.4 |
| Data | Reload on `/c/<id>` | IndexedDB boot snapshot loads `main` instead of `<id>` | yes | P0.14 |
| Navigation | First visit to a route | chunk fetched through the Worker, then RPC to a possibly cold DO | slow | P1.5 |
| Navigation | Revisit a page | query cache is memory only and lost on every reload | slow | P1.4 |

### 2.3 Hang-risk inventory (static scanner)

`scan.py` (§10) counts risky patterns in non-test source. tock has 445 files and 149,954 lines. t3code has 3,126 files and 976,902 lines, so the last two columns are normalized per 100k lines.

| Pattern | tock count | tock / 100k | t3code / 100k | Notes |
|---|---:|---:|---:|---|
| `Effect.runFork` | 22 | 14.7 | 0.4 | 14 in `rpc.ts`; module-scope forks in `app-store.ts:1259,1272` and `live-sync.ts:285,299` |
| `Effect.runSync` | 17 | 11.3 | 1.1 | 11 in `rpc.ts` |
| `Scope.makeUnsafe` (never closed) | 3 | 2.0 | 0.2 | `app-store.ts:1069`, `rpc.ts` |
| `Context.Service` | 0 | 0 | 29.5 | no services anywhere |
| `ManagedRuntime` | 0 | 0 | 0.9 | t3code: `apps/web/src/lib/runtime.ts` |
| `Effect.fn` / `fnUntraced` | 1 / 0 | 0.7 / 0 | 341 / 69 | no spans, so no timing data |
| Hand-rolled `isRecord` / `isObject` | 13 | 8.7 | 1.8 | Effect's LLMS.md says use `Predicate` |
| `JSON.parse` | 86 | 57 | 16 | mostly unvalidated at boundaries |
| Empty `catch {}` | 96 | 64 | 14 | errors disappear |
| `.catch(() => undefined/null)` | 77 | 51 | 23 | same |
| `useEffect` | 168 | 112 | 41 | t3code lint: effects only for external sync |
| Raw `fetch(` without a signal | ~20 real | — | — | 8 in `server/src/memory/skills.ts` (GitHub), `embeddings.ts:80`, `push.ts:346`, `djs.ts:22` |
| `await this.lifecycle.start()` | 62 | — | 0 | every RPC waits on H6 |
| Never-resolving promise | 1 | — | — | `lazyWithRetry.ts`: Suspense waits forever if the reload doesn't happen |
| Infinite CSS animations | 42 | — | — | `yuki-idle.css` and others; t3code: "no continuously repainting animations" |

## 3. Measurements (from v1, still valid)

| Item | Value |
|---|---|
| Cold load, signed out, desktop | FCP 1.20 s, LCP 1.33 s, 2,165 KB over 67 requests; Clerk ≈400 KB over 14 requests, starting at 1.54 s |
| Cold load, signed out, mobile (150 ms RTT, 1.6 Mbps, 4× CPU) | FCP 3.71 s, LCP **6.73 s**, load 11.8 s, longest task 345 ms |
| Boot JS closure | 45 files, 2,113 KB raw / **571 KB brotli** (budget: 699.6 KB gzip against 340 KB) |
| + AppShell / + ThreadScreen (incremental) | +402 KB brotli / +641 KB brotli; **≈4.7 MB raw / 1.2 MB brotli to see a chat** |
| Biggest boot offenders | `shiki` 837 KB (622 KB is base64 WASM), pulled in through the preload helper (`vite.config.ts:203`); `AlloVariable.woff2` 947 KB preloaded; react-dom + Clerk 320 KB; `ui` 141 KB (Base UI + Radix + cmdk through the `components/ui` barrel) |
| AppShell offenders | duetoicons full registry, 815 KB (`lib/glyph.ts:2`) |
| Edge | static file 29–40 ms; Worker-first `/assets` miss 178–774 ms; Worker-first HTML 400–426 ms |
| Backend Worker | 11,627 KB (8.15 MB JS + 3.75 MB WASM); `wrangler check startup` 103 ms active CPU; cold isolate +460 ms |
| Connect/deploy (production telemetry) | connect 14,475 ms and 18,413 ms; upgrade 9,297 ms and 9,997 ms |
| Zone | Early Hints off, 0-RTT off, Always Use HTTPS off, Tiered Cache off, min TLS 1.0, email obfuscation on |

## 4. t3code comparison: what it does that tock does not

t3code's `AGENTS.md` lists "Performance without compromise" as a non-negotiable. It names exactly the regressions tock has: "too much data over websockets, css animations causing gpu spikes, lists being hard to render". Each row is something to copy.

| Area | t3code | tock today | Action |
|---|---|---|---|
| Clerk loading | Lazy chunk, imported only when cloud config exists (`main.tsx`: `import("./components/clerk/BrowserManagedAuthShell")`). Clerk load failure is detected and offers a reload (`clerkLoadFailure.ts`). | Clerk in the boot chunk; no error state (H3) | P0.8, P1.1 |
| Boot sequencing | Renders after `router.load()`; preloads the chat route chunk **while** auth is checked (`router.loadRouteChunk`) | Splash → Clerk → control plane → then the AppShell chunk (H10) | P1.1–1.2 |
| Chunking | No `manualChunks`. A **chunk-cycle guard** fails the build ("a static import cycle … blanks the app at boot"). A **drop-unreferenced-assets** plugin removes unused WASM. | `manualChunks` caused the shiki leak; no guards | P0.1, P4.3 |
| Browser floor | `target: ["chrome111","edge111","firefox114","safari16.4","ios16.4"]` in both build and dev | `es2024`, no floor (H7) | P0.6 |
| Chunk-error recovery | `chunkReloadGuard` keyed by **build id** and kept across boots; `preloadChunk` never reloads on a speculative failure | 20 s window; a never-resolving promise | P0.7 |
| Connection runtime | One supervisor owns retries. "An open socket does not mean the environment is usable." Auth and offline failures wait for an explicit wakeup with a reason. Probes before replacing a socket. | Ported supervisor, but ticket, CORS, DNS and auth failures collapse into one silent retry (H5) | P0.12 |
| Wire invariants | Bounded windows on cold open, history and resume; no raw tool bodies in snapshots; live command output bypasses events; incremental shell sync; enforced in CI (`transferBudgetV2`, `wireTransferBenchmark`, `wireEfficiency`) | Full transcript on cold open (H11); no wire budget | P2.4, P4.2 |
| Benchmarks | `report:client` (A/B cold and cached loads, thread-switch latency, DOM census), `report:server`, `report:wire`, `profile:startup` | `budget.ts` only, and deploys skip it | P4.1–4.2 |
| React discipline | Effects only for syncing with external systems (lint `no-unreasoned-state-sync`); `useStableCallback` in long-lived components to avoid retaining old renders; no continuously repainting animations | 168 `useEffect`; 42 infinite animations | P3.4 |
| Effect | `Effect.fn` spans everywhere (3,110); services with layers; `ManagedRuntime` for the web runtime | Islands of Effect inside imperative classes (§5) | P3 |
| UI primitives | Base UI only, including `@base-ui/react/autocomplete` | Base UI + Radix + cmdk | P1.6 |

## 5. Effect v4 review

The full how-to, with verified v4 APIs, t3code patterns and the client and server target architecture, is in [effect-architecture.md](effect-architecture.md). This section lists the issues.

The reference is the canonical `Effect-TS/effect` repo (v4 is on `main`; `effect-smol` is archived), its `LLMS.md`, and your Effect v4 playbook. tock uses Effect **in islands**: the RPC client, protocol schemas, JWT verification, a few server utilities. The server DO, the stores and most of the client state are plain promises and classes. That is not wrong in itself. The problems are where the islands meet the rest of the code:

| # | Issue | Where | Why it matters | Fix (v4 API) |
|---|---|---|---|---|
| E1 | The RPC client is an imperative class that escapes Effect at every method: 14 `runFork`, 11 `runSync`, an unclosed `Scope.makeUnsafe`, listeners registered in the constructor and never removed | `lib/rpc.ts` | Fibers have no owner, so teardown, tests and sign-out cannot interrupt them cleanly; no shared logger or tracer | Define `RpcConnection` as a `Context.Service` with `static readonly layer`. Build **one** `ManagedRuntime.make(AppLayer)` in `lib/runtime.ts` (t3code's pattern). Expose a thin `runtime.runFork` facade to React. Use `Effect.forkScoped` inside the layer. |
| E2 | `runFork` side effects at module scope | `live-sync.ts:285,299`, `app-store.ts:1259,1272` | Importing a module starts long-lived fibers, so import order becomes behaviour and HMR or tests leak them | Move them into the `LiveSync` service's layer, started by the runtime |
| E3 | A new layer is built per request for JWT checks | `server/src/security/access.ts:130`, `control-plane/src/clerk-auth.ts:121`, `automation/push.ts:300` | Each request re-imports JWK keys and rebuilds the crypto layer, which costs CPU on every authenticated request | Build the layer once per isolate; keep `Jwks` in a memoized service refreshed on TTL; run through one `ManagedRuntime` |
| E4 | No spans | 1 `Effect.fn` in total | No timing for cold starts, RPC or snapshots, so H6 and H11 cannot be measured | `Effect.fn("Rpc.call")`, `Effect.fn("Do.snapshot")` and so on, plus a tiny tracer that writes `Server-Timing` and an RPC `t` field |
| E5 | Hand-rolled guards and unvalidated `JSON.parse` at boundaries | 13 `isRecord`-style helpers; 86 `JSON.parse` (localStorage backend config, hot snapshot, D1 rows, MCP JSON) | Corrupt local state becomes undefined behaviour at boot, an H-class "never loads" risk | `Predicate.isObject`/`isString`; `Schema.decodeUnknownOption(Schema.fromJsonString(X))` at each boundary; on a decode failure, **drop the cached value and continue** |
| E6 | Raw `fetch` without timeouts on the server | `memory/skills.ts` (8), `embeddings.ts:80`, `push.ts:346`, `djs.ts:22`, `artifacts.ts:211` | A slow upstream holds the DO (and with `io_tasks_prevent_eviction`, keeps it alive) | `HttpClient` with `Effect.timeout` and `Effect.retry(Schedule…)`, or at minimum `AbortSignal.timeout` everywhere; `Effect.abortSignal` for cancellation |
| E7 | `Date.now()` is used 270 times; `DateTime` and `Clock` only 39 | everywhere | Time-dependent logic (reconnect backoff, TTLs) is hard to test deterministically | Use `Clock` in Effect code; low priority |
| E8 | Custom error classes add a `brand` type parameter to `Schema.TaggedError` | `lib/effect.ts`, `rpc.ts` | Works, but differs from the documented `Schema.TaggedError<Self>()(tag, fields)` | Leave as is |

What **not** to do: rewrite the DO in Effect. The gains come from E1–E6 at the boundaries, plus spans that make H6 and H11 measurable.

## 6. Findings and fixes by layer (updated with the decisions)

### A. Bundle

| # | Fix | Effect |
|---|---|---|
| A1 | Delete `manualChunks` (`vite.config.ts:203-207`). Add t3code's chunk-cycle guard and a CI denylist so the boot closure can never contain shiki, katex, pdfjs, tiptap or the full duetoicons registry. | −255 KB brotli at boot |
| A2 | **Remove shiki.** Route `chat/markdown/MarkdownCodeBlock.tsx` through `lib/code-highlight.ts` (sugar-high, already used by the composer); delete `chat/markdown/shiki.ts` and the `shiki` dependency. If highlighting is ever heavy, move it to a worker (claude.ai moved code-fence tokenization to a worker). | removes 837 KB, the 622 KB WASM, and ~200 language chunks |
| A3 | **duetoicons stays as a subset.** Generate `glyph-icons.generated.ts` at build time from `DUETO_SLUG_MAP` (only the mapped names) instead of `DuetoIcon` with the full registry. | −185 KB gzip from AppShell |
| A4 | **Replace lucide with hugeicons:** 71 icons across 75 files, done as a codemod. Keep one `<Icon>` wrapper and import icons per name, never through barrels. | one icon system |
| A5 | **Remove Radix and cmdk.** Rebuild `components/ui/command.tsx` on Base UI (`Dialog` + `Autocomplete`/`Combobox`, as t3code does). **Remove the `components/ui` barrel import from boot:** `router.tsx` should import `toast`, `tooltip` and anchored toast directly. | −40–60 KB at boot |
| A6 | Subset AlloVariable to Latin + Latin-Ext with the wght axis only, add `unicode-range`, and preload only that subset. | 947 KB → ~60–120 KB |
| A7 | Lazy-load zod and OpenUI (`visual-store`) on the first visual block; lazy-load the command palette. | −55 KB brotli on the chat route |
| A8 | Inline critical shell CSS; ship only the active theme's tokens. | faster FCP |
| A9 | Set an explicit browser target matching t3code's list, and serve an "unsupported browser" page through a tiny inline feature check rather than a blank screen. | H7 |

### B. Boot, auth and data

| # | Fix |
|---|---|
| B1 | **Stale-while-revalidate gate.** If a backend config with a matching `clerkUserId` and the onboarding flag are cached, render AppShell from the hot snapshot at t=0. Verify Clerk and the control plane in the background, and tear down only on a *confirmed* mismatch. Never show the signed-out onboarding while `!isLoaded`. |
| B2 | **No live backend before auth when the cache belongs to someone else.** Start RPC only if the cached config has a `clerkUserId` and the Clerk session cookie exists. Otherwise wait. Never fall back to same-origin `/ws` on app.kiko.works; `resolveBackendWsUrl` returns `null`, and the supervisor parks. |
| B3 | Start AppShell and ThreadScreen chunk loads in `main.tsx` in parallel with auth (t3code: `router.loadRouteChunk`). An inline script adds `modulepreload` and `preconnect` for the backend origin from localStorage. |
| B4 | Bring back the static L0 paint from the hot snapshot (`main` had it) so returning users see their sidebar and last messages in under 100 ms. |
| B5 | Fix `/^\/t\//` → `/^\/c\//` in `bootApp`. |
| B6 | Persist the TanStack Query cache in IndexedDB (settings, models, providers, routines, catalog); push invalidation keeps it fresh. |
| B7 | Prefetch route chunks on idle and on hover (`preloadChunk` semantics: never reload on a speculative failure). |
| B8 | Ticketless WebSocket auth (key in `Sec-WebSocket-Protocol`, verified by the Worker), which removes a preflight and a POST per connect. |

### C. Edge and deploy

| # | Fix |
|---|---|
| C1 | `run_worker_first` = `["/api/control/*", "/_bundles/*"]` only. Move cache headers to `dist/_headers`. Turn on the zone's Always Use HTTPS. |
| C2 | **Keep the previous 3 builds' `/assets` in each upload.** Hashed names make this safe, and Workers assets deduplicate by hash. |
| C3 | Zone: Early Hints on, 0-RTT on, Smart Tiered Cache on, min TLS 1.2, email obfuscation off. |
| C4 | Put backend metadata in Clerk `publicMetadata` so it arrives in the JWT, removing the D1 call from boot. Otherwise enable D1 read replication. |
| C5 | One deploy script, run on every deploy: typecheck → tests → build → budget → boot denylist → chunk-cycle guard → `wrangler check startup` budget → deploy. Push the branch so `main` matches production. |

### D. Backend and Durable Object

| # | Fix |
|---|---|
| D1 | Lazy server modules: unpdf, pdf-lib, postal-mime, ical.js, yaml, photon and djs WASM, and the provider SDKs where possible. Target under 2 MB evaluated at startup and under 30 ms in `wrangler check startup`. |
| D2 | **Make startup cheap and non-blocking.** Only what correctness needs runs inside `blockConcurrencyWhile` (schema version check, settings read). Run `reconcileRoutineSessions`, `restoreSubscribedWatches` and the MCP restore in `ctx.waitUntil` after the first response. Build stores lazily. Run index DDL only on a version change. Wrap startup in a timeout that reports a typed error to clients instead of hanging. |
| D3 | Connect MCP lazily, on the first tool call. Remove `durable_object_io_tasks_prevent_eviction` unless a flow needs it. |
| D4 | **Bounded snapshots (t3code's wire invariants).** The cold open sends the last N entries (byte- and row-bounded) without raw tool bodies; older pages load on scroll; resume works across eviction using a persisted cursor. |
| D5 | `Server-Timing` plus spans (E4). |

## 7. The plan

Phases are ordered by **hangs removed first, then speed**. Each phase ends at a gate that can be measured.

### Phase 0: the app always loads or says why (2–3 days)

| Item | Change | Closes |
|---|---|---|
| P0.1 | Delete `manualChunks`; boot denylist in CI | shiki at boot |
| P0.2 | Subset and stop preloading the 947 KB font | bandwidth contention |
| P0.3 | Remove the `components/ui` barrel from the boot import path | Radix and cmdk at boot |
| P0.4 | `run_worker_first` trimmed, `_headers`, zone settings (C1, C3) | 400 ms HTML, 770 ms chunks |
| P0.5 | Keep old `/assets` across deploys (C2) | H9 |
| P0.6 | Browser target list plus an unsupported-browser page | H7 |
| P0.7 | Inline boot-error handler: `window.addEventListener("error")` for module script failures, a build-keyed reload guard, and no never-resolving promises | H8, H9 |
| P0.8 | Detect Clerk failure (`status === "error"` or script `onerror`) and show "Sign-in service unreachable" with Retry. Turn off Clerk bot protection or move it to the sign-in action only. | H3 |
| P0.9 | **Split connect into a job.** `POST /connect` returns `202 {jobId}` after the OAuth exchange (the code is spent exactly once, server-side). The deploy runs in `ctx.waitUntil`, or better, a Workflow or Durable Object job. The browser polls `GET /connect/:jobId` with step names ("Uploading", "Enabling route", "Verifying reachability"). Retries resume the job and never restart OAuth. | H2 |
| P0.10 | Never delete an existing Worker automatically; ask the user | data loss |
| P0.11 | **Reachability before handoff.** The control plane verifies `/api/v1/health` from outside (a Cloudflare-side fetch plus a DNS-over-HTTPS lookup) before it returns the origin. The browser checks DoH before its first connect. If the subdomain is new and not yet resolvable, show "Your backend is warming up (DNS)" with a countdown instead of letting the browser cache NXDOMAIN. Longer term: give each backend a hostname under a domain you control (Cloudflare for SaaS / custom hostname), so DNS is already warm. | H1 |
| P0.12 | **Typed connection states.** `dns_unresolved`, `cors_blocked`, `ticket_failed`, `unauthorized`, `backend_down` and `starting` each get UI and a Retry. Ticket failures are not swallowed. `ALLOWED_ORIGINS` includes the dev port and preview origins. | H5 |
| P0.13 | Never connect before auth for a foreign cache, and never use the same-origin `/ws` fallback on app.kiko.works | H4 |
| P0.14 | `/t/` → `/c/` | wrong thread hydrated |

**Gate:** in Playwright, with Clerk blocked, DNS failing, CORS denied, a ticket 500, iOS 16.0 user agent parsing, a mid-session deploy, and a signed-out tab with a stale config, every scenario shows a specific message and a working action within 5 s. Zero background loops in a signed-out tab. Boot closure ≤ 330 KB brotli; mobile signed-out LCP ≤ 3.5 s.

### Phase 1: local-first boot and instant navigation (about 1 week)

| Item | Change |
|---|---|
| P1.1 | B1 stale-while-revalidate auth gate; Clerk moved to a lazy chunk (t3code pattern) |
| P1.2 | B3 parallel chunk loads, preconnect, early WebSocket |
| P1.3 | B4 L0 paint from the hot snapshot |
| P1.4 | B6 persisted query cache |
| P1.5 | B7 idle and hover prefetch |
| P1.6 | A5 Base UI command palette; Radix and cmdk removed |
| P1.7 | B8 ticketless WebSocket |

**Gate:** a returning user sees their sidebar and last messages in ≤150 ms (desktop) and ≤600 ms (mobile) after the HTML arrives; live in ≤1 s on desktop; revisited pages paint with 0 network requests.

### Phase 2: backend cold path (1–2 weeks)

| Item | Change |
|---|---|
| P2.1 | D1 lazy server modules |
| P2.2 | D2 non-blocking startup |
| P2.3 | D3 lazy MCP and eviction |
| P2.4 | D4 bounded snapshots and resume across eviction |
| P2.5 | D5 `Server-Timing` |
| P2.6 | C4 backend metadata in the JWT |

**Gate:** `wrangler check startup` ≤ 30 ms; cold isolate ≤ 120 ms; DO wake to first RPC answer ≤ 150 ms with 10 MCP servers configured; a cold thread open costs ≤ 64 KB on the wire for any thread length.

### Phase 3: Effect shape and React discipline (1–2 weeks, alongside Phase 2)

| Item | Change |
|---|---|
| P3.1 | E1–E2: `lib/runtime.ts` with one `ManagedRuntime`; `RpcConnection` and `LiveSync` as `Context.Service`s with layers; no module-scope forks |
| P3.2 | E3: memoized JWT and crypto services per isolate |
| P3.3 | E4–E6: `Effect.fn` spans on the RPC, snapshot and deploy paths; `Predicate` and `Schema.fromJsonString` at boundaries; timeouts on every outbound call |
| P3.4 | Adopt t3code's `no-unreasoned-state-sync` lint rule and add a lint for infinite animations (t3code states that one as a rule); `useStableCallback` in `Composer` and `ThreadScreen`; pause `yuki-idle` animations when offscreen or when `prefers-reduced-motion` is set |

### Phase 4: guardrails, so it can't regress

| Item | Change |
|---|---|
| P4.1 | Port t3code's `report:client` idea: Playwright A/B on cold and cached loads plus thread switches, desktop and mobile profiles (`trace.mjs` is the seed) |
| P4.2 | A wire budget test: cold-open bytes per thread length, subscription counts, and refetches on reconnect |
| P4.3 | Build guards: chunk cycles, boot denylist, unreferenced assets, budget (with lowered thresholds) |
| P4.4 | RUM: `performance.mark` at `html`, `shell-painted`, `ws-open`, `first-snapshot` and `interactive`, plus typed connection-failure counts, to Workers Analytics Engine |
| P4.5 | Failure-mode E2E suite: every row of §2.2 as a test |

### Phase 5: order-of-magnitude bets

- **Same-origin backends:** a hosted dispatch namespace (Workers for Platforms) behind app.kiko.works removes CORS, the separate TLS connection, DNS propagation (H1) and per-user cold isolates. This is a product decision (BYO account versus hosted).
- **Local replica:** SQLite in OPFS (sql.js is already a dependency) as the read model, with change rows from the DO. Navigation and search become local queries.
- **A correct service worker:** versioned shell precache plus navigation preload, instead of unregistering on every boot.

## 8. Expected impact

| Metric | Today | After P0 | After P0–P3 |
|---|---:|---:|---:|
| Scenarios in §2.2 with no exit | 8 | 0 | 0 |
| Background request loops in a signed-out tab | ∞ (11/min measured) | 0 | 0 |
| Boot JS (brotli) | 571 KB | ~300 KB | ≤150 KB |
| Critical-path bytes including font and Clerk | ~2.2 MB | ~0.7 MB | ~0.3 MB |
| Returning user content visible, mobile (derived) | ~12–18 s | ~5 s | ≤0.6 s |
| Returning user content visible, desktop (derived) | ~3–4 s | ~2 s | ≤0.15 s |
| New-user connect wait | 14.5–18.4 s, can fail with no retry | progress steps, resumable | same, with background deploy |
| Forced reloads per deploy per open tab | 1 every 5–10 min | 0 | 0 |
| Thread cold open bytes (1,000 messages) | full transcript | full transcript | ≤64 KB |
| Backend cold isolate | +460 ms | +460 ms | ≤120 ms |

## 9. What I could not verify

- Firefox and WebKit runs: Playwright needs system libraries this machine lacks (installing them needs sudo). H7 is from static analysis of the built chunk.
- How often H1 happens: the mechanism is confirmed, but there is no RUM yet to count it. P4.4 adds that.
- Live Durable Object cold-start timing (H6): that needs an authenticated session against your backend, and I did not use your access key. D5 and E4 make it measurable.

## 10. Reproduce

Scripts are in `~/.capy/work/audit/` on this machine. They are small and can move into `scripts/`.

```bash
node graph.mjs <dist> AppShell,ThreadScreen      # boot and lazy closures, raw and brotli
node trace.mjs https://app.kiko.works/ mobile    # waterfall, LCP, long tasks
node exp.mjs clerk-blocked|stale-backend|stale-backend-clerk-blocked
node wsloop.mjs seed                             # counts background loops over 60 s
python3 scan.py <repo>                           # hang-risk and Effect-usage inventory
bun scripts/budget.ts                            # repo budget
npx wrangler check startup                       # backend startup CPU
dig SOA workers.dev                              # negative-cache TTL (1800)
```

## 11. Notes

- The Cloudflare token was used read-only: scripts, settings, deployments, domains, zone settings, D1 metadata, and `SELECT`s on `user_backends` (origin and version only) and `deploy_events` (action, ok and duration). **Rotate it**, because it was pasted in chat.
- `plan/cloudflare-engineering.md` describes older code (non-hibernating WebSockets, `JournalStorage`). The deployed code already hibernates WebSockets and uses an LRU conversation store, so those items are stale.
