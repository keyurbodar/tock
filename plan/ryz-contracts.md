# Ryz program: lanes, contracts and the verification bar

Goal: app.kiko.works always loads, or says why it can't and offers a way forward. Returning users see their data instantly, the stack is fully on Effect v4, and dead code and slop are removed. Every item in `plan/performance-audit.md` (phases 0–5, except Workers for Platforms) and every step in `plan/effect-architecture.md` lands, proven on the real artifact.

Integration branch: `ryz/full-send`, local only, owned by the Captain. Each lane works on its own branch in its own git-twig worktree. The Captain merges the lanes into `ryz/full-send`. Nothing is pushed, deployed or opened as a PR until the operator says so, and then there is exactly one PR.

## Lanes and file ownership

| Lane | Branch | Worktree | Owns (writes) | May read |
|---|---|---|---|---|
| **WEB** | `ryz/web` | `/home/ubuntu/.capy/work/ryz/web` | `apps/web-react/**`, root `package.json` scripts that only touch web, `scripts/` files it creates for web checks | everything |
| **EDGE** | `ryz/edge` | `/home/ubuntu/.capy/work/ryz/edge` | `apps/server/src/{index.ts,env.ts,worker-env.ts,types.ts,wasm.d.ts}`, `apps/server/src/{do,http,security,lib}/**`, `apps/server/{wrangler.jsonc,package.json,scripts,vitest.config.ts,tsconfig.json}`, tests for those, `apps/control-plane/**`, `packages/protocol/**`, `packages/client/**`, `packages/artifacts/**`, `packages/artifact-runtime/**`, `packages/lint/**`, `alchemy.run.ts`, `tsconfig*.json`, `knip.jsonc`, `.github/**`, `scripts/` files it creates for server or deploy checks | everything |
| **DOMAIN** | `ryz/domain` | `/home/ubuntu/.capy/work/ryz/domain` | `apps/server/src/{storage,memory,mcp,automation,files,channels,runtime}/**`, the new `apps/server/src/platform/**`, and the `apps/server/test/**` files for those areas | everything |

A lane that needs a change in the other lane's files writes the request to `~/.capy/drive/captain-ryz/handoffs/<lane>-needs.md` and pings the Captain. Root `package.json` and `bun.lock`: EDGE owns dependency changes in its packages, and WEB owns them in `apps/web-react/package.json`. Both lanes run `bun install` in their own worktree, and the Captain resolves `bun.lock` at merge.

Local dev ports, so the lanes never collide:
- WEB: Vite `5201`, wrangler `8801`
- EDGE: Vite `5202`, wrangler `8802`
- DOMAIN: Vite `5204`, wrangler `8804`
- Captain: Vite `5203`, wrangler `8803`

## Wire contracts (both lanes build to these, so neither waits on the other)

**C1. Protocol version gate.**
- Server `GET /api/v1/health` returns `{ ok: true, version: string, protocol: 4, capabilities: {...existing} }`.
- `KIKO_SERVER_VERSION` becomes `0.3.0` (control-plane `wrangler.jsonc` and `packages/protocol/src/releases.ts`).
- The client requires `protocol >= 4`. A lower or missing value maps to the connection state `Blocked: unsupported_version`, whose UI is a one-click backend update through the existing control-plane upgrade route.
- Any wire contract change bumps `KIKO_PROTOCOL` and `KIKO_WS_PROTOCOL` together, in the same commit, so an older backend is refused rather than half-working. Example: protocol 4 added the `events.subscribed` ack that opens `events.subscribe`.

**C2. WebSocket auth without a ticket.**
- The client opens `new WebSocket(url, ["kiko.v4", "kiko.auth." + base64url(accessKey)])`.
- The Worker reads `Sec-WebSocket-Protocol`, authenticates the key in constant time, and forwards the upgrade to the DO. The 101 response carries `Sec-WebSocket-Protocol: kiko.v4`.
- `POST /api/v1/auth/ws-ticket` and `KIKO_API.wsTicket` are deleted.
- Same-origin cookie auth (self-hosted single-tenant) keeps working: no `kiko.auth.*` subprotocol means the cookie is used.

**C3. Typed HTTP failures from the backend Worker.**
- `401 {ok:false,error:"unauthorized"}`
- `426 {ok:false,error:"protocol_mismatch",protocol:3}`
- `503 {ok:false,error:"starting"}` with `Retry-After: 1` while the DO startup budget is exceeded
- CORS: every response, including errors and preflights, carries the CORS headers for allowed origins. `access-control-max-age: 7200`. Allowed origins default to `https://app.kiko.works`, plus any loopback origin on any port.

**C4. Bounded snapshots and history (t3code wire invariants).**
- The `chat.subscribe` snapshot carries at most **60 entries and 256 KB**, newest last, plus `window: { hasOlder: boolean, oldestCursor: string | null }`.
- Tool result bodies over **2 KB** are replaced by `{ omitted: true, bytes: number }` on snapshots and history pages.
- New unary RPC `chat.history { sessionId, before: string, limit <= 60 } -> { entries, hasOlder, oldestCursor }` uses the same bounds.
- New unary RPC `chat.toolOutput { sessionId, entryId } -> { body }` fetches a full body when a row is expanded.
- Resume across eviction: the stream id and seq persist in SQLite. `chat.subscribe {sessionId, streamId, seq}` replays deltas whenever the log still covers `seq`, whether or not the watch was live, and otherwise sends a bounded snapshot.
- Reducer and merge logic live in `packages/client` (EDGE). WEB renders the "load older" behaviour and the expand-to-fetch behaviour through the `packages/client` API that EDGE exports. EDGE writes the exact exported function names to `handoffs/edge-api.md` as soon as they exist.

**C5. Connect job (control plane).**
- `POST /api/control/cloudflare/connect {code, codeVerifier, redirectUri, timezone}` performs the OAuth exchange **server-side exactly once** and returns `202 { jobId }` within 15 s.
- `GET /api/control/jobs/:id` returns `{ id, state, step, startedAt, updatedAt, accounts?, backend?, error?: { fault: "user"|"platform"|"transient", message } }`.
  - `state` is one of `exchanging | choose_account | uploading | enabling_route | verifying_reachability | done | failed`.
- `POST /api/control/jobs/:id/account { accountId }` continues a `choose_account` job.
- `POST /api/control/jobs/:id/retry` resumes from the failed step without restarting OAuth.
- The job runs in a Durable Object (or `ctx.waitUntil` plus D1 state, the lane picks and proves it) and survives the browser closing.
- `verifying_reachability` passes only when a DNS-over-HTTPS lookup of the backend host answers and `/api/v1/health` returns protocol 4 or higher. It retries with backoff for up to 10 minutes, and the job reports `step: "dns_pending"` meanwhile.
- The client must not resolve the backend host before `done`, which avoids poisoning negative DNS caches.
- An existing Worker is never deleted automatically. That case ends `failed` with `fault: "user"` and an explanation.

**C6. Server-Timing.** Backend HTTP responses include `Server-Timing` entries for `auth`, `do-start`, `handler` and `total`. RPC replies may carry `t` (ms) in development builds.

**C7. Server domain services (DOMAIN provides, EDGE composes).**
- DOMAIN creates `apps/server/src/platform/` with the base services every domain service depends on:
  - `DoStorage` (`ctx.storage` and `ctx.storage.sql`)
  - `DoEnv` (the Worker `Env`)
  - `DoTasks` (`ctx.waitUntil` and alarm scheduling)
  - outbound HTTP through `effect/http/HttpClient`, with a timeout and retry policy
- Every domain area becomes `Context.Service` classes under the id `kiko/server/<area>/<Name>`, each with a module-level `layer` whose requirements are only platform services or other domain services. Examples: `Threads`, `Sessions`, `Vault`, `Memory`, `Mcp`, `Files`, `Workspace`, `Routines`, `Pipelines`, `Skills`, `Plugins`, `Catalog`, `Push`, `Email`, `Artifacts`, `Surfaces`, `Visuals`, `Tasks`, `Deliverables`, `Notes`, `Subagents`, `Models`, `Djs`. DOMAIN also exports `DomainLayer` (all of them merged) from `apps/server/src/platform/DomainLayer.ts`.
- Every domain method is an `Effect.fn("<Name>.<op>")` with `Schema.TaggedError` failures. Expensive resources (MCP connections, WASM, PDF and Office libraries, provider SDKs) are acquired lazily on first use.
- EDGE builds the per-DO `ManagedRuntime` from `DomainLayer` plus the platform layers, and writes the RPC handlers against these services. Until DomainLayer lands, EDGE codes against the service ids and shapes DOMAIN publishes in `/home/ubuntu/.capy/drive/captain-ryz/handoffs/domain-api.md`, which DOMAIN writes first, before any conversion.

## Effect shape (all lanes, all in)
**All in on Effect v4.** Every capability on the client, the Worker, the Durable Object and the control plane is an Effect service, the t3code way. Plain TypeScript stays only for pure functions and inside third-party adapter internals (the pi-durable harness), and those adapters are wrapped as services where Effect code meets them. Follow `plan/effect-architecture.md` §1 and §7:
- capabilities are `Context.Service` classes with layers
- reusable effectful functions are `Effect.fn("Svc.op")`
- effects run only at boundaries through a `ManagedRuntime`
- every fiber has an owner
- failures are `Schema.TaggedError` classes recovered with `catchTags`
- every boundary value is decoded with Schema

EDGE turns on the Effect language service for every package (it owns the `tsconfig*.json` files). WEB fixes what that reports in `apps/web-react`, and DOMAIN fixes it in its areas.

## Verification bar (per lane, before reporting a unit done)
1. `bun run typecheck`, `bun run lint`, `knip` and the lane's unit tests pass for the touched packages.
2. **Live:** the lane drives the real surface with Playwright against its own local stack (wrangler dev + Vite on its ports). The scenarios come from §2.2 of the audit (Clerk blocked, DNS failing, CORS denied, 401, protocol mismatch, mid-session deploy, signed-out stale config, iOS 16.0 parse, long-thread cold open, DO cold start with MCP configured). Each scenario runs as a test that failed on the base and passes on the lane. Scenarios needing production Clerk run against https://app.kiko.works only as read-only baselines.
3. **Perf:** the before number on `44428255` and the after number, measured with the same probe (`graph.mjs`, `trace.mjs`, `scan.py`, `bun scripts/budget.ts`, `wrangler check startup`, bytes per cold open). Apply `benchmark-checklist` before reporting any number.
4. Real Cloudflare (EDGE): only throwaway Workers named `kiko-canary-ryz-*`, deleted in a `finally`. Credentials come from `source /home/ubuntu/.capy/work/ryz/cf.env`; never print or commit them. No change to the zone, the D1 database, `kiko-app` or any production resource. Production configuration changes are written as scripts for the operator to run.
5. Commit each verified unit on the lane branch with a `type(scope): subject` message. Append a row per decision to `~/.capy/drive/captain-ryz/handoffs/<lane>-trail.tsv` (show-me-your-work).

## Ruling R1 (02:35): DOMAIN migrates its callers in EDGE files

- When DOMAIN converts an area, the **same commit** migrates that area's call sites everywhere, including `do/**` and `http/**`, and deletes the old class. No old class survives next to its service. Inside EDGE files these are call-site edits only: replace the store access with the service call, and replace constructor wiring with the per-DO runtime from `apps/server/src/platform/DomainRuntime.ts`. No restructuring or reformatting.
- **EDGE freeze:** until the Captain announces "DOMAIN conversions integrated", EDGE makes no structural edits to `do/index.ts`, `do/rpc.ts`, `do/session-ops.ts`, `do/context.ts` or `http/**`. Frozen work: the DO runtime composition, startup/`blockConcurrencyWhile` (D2), and the `RpcProtocol.toLayer` handler rewrite. EDGE works first on the lint and tsconfig, `security/` (AccessVerifier), the Worker-entry parts of C1–C3 and C6, C5 in the control plane, the C4 protocol and `packages/client` reducer, and the deploy guardrails.
- **EDGE-owned `do/` files outside the freeze** (`stream.ts`, `ws-codec.ts`, `run-state.ts`, `stream-diff.ts`, `domain-sync.ts`): DOMAIN's call-site edits there go in their own small commits. The Captain integrates often and resolves conflicts.
- **Integration rhythm:** every lane merges `ryz/full-send` before starting work on any `apps/server/src/do/**` file, and the Captain merges finished lane units into `ryz/full-send` at least hourly.

## Ruling R2 (02:38): Vault, ExecutionGuards and the domain errors move to DOMAIN

- DOMAIN moves `security/vault.ts` to `storage/Vault.ts` and `lib/guards.ts` to `runtime/Guards.ts`, and moves the four domain errors in `lib/effect.ts` into their areas. Each move deletes the old file and migrates every caller in the same commit, with no shim.
- EDGE keeps `security/access.ts`, `security/webhook-auth.ts`, the rest of `lib/` and anything left in `lib/effect.ts`. EDGE does not edit the three moved files.

## Ruling R3 (02:43): fresh start, no legacy code anywhere

The operator: "feel free to delete our worker to start newly. I don't want any kind of code for legacy stuff." So there is nothing to migrate from. Every lane deletes legacy paths instead of carrying them.

- **Backend Worker:** new deploys use a fresh Worker name (`yuki`) with a single DO migration (`v1`, `new_sqlite_classes: ["TockDO"]`). Delete:
  - the `[10061]`/`[10064]` legacy-class recovery and the DELETE-and-redeploy path
  - the OwnerDO handling and the `v2`/`v3` OAuthStore migrations
  - `keep_bindings` workarounds that exist only for old versions
  
  P0.10 is moot. The old `kiko` Worker in the operator's account gets deleted at cutover; the operator approved that.
- **Storage schemas:** each one is a single current schema with no upgrade steps:
  - DO SQLite (`ensureSchema`, `conversation-storage` `#migrate`, the default catalog-source cleanup `DELETE`s, `ensureColumns`)
  - control-plane D1, including the dead better-auth tables `user`/`session`/`account`/`verification`, dropped by a migration that runs at cutover
  
  A schema version check stays only as a guard that rebuilds or refuses unknown versions.
- **Protocol:** C1's gate stays, for future skew between the web app and a backend. Nothing special-cases 0.2.x. `ws-ticket` is gone, with no fallback. C2's cookie path stays only if local dev or tests need it; otherwise delete it.
- **Client storage:** no key migrations. Delete them:
  - the `neutral` → `lighter` theme mapping
  - old `kiko.*`/`tock:*` keys and `tock:shell-updated`
  - legacy cache schema handling in `idb` and `hot-snapshot`
  
  One current key set, and anything unknown is ignored and cleared.
- **Canary proofs:** fresh deploy and upgrade from the new version to a newer build only. There is no upgrade-from-0.2.1 scenario.

## Ruling R4 (03:37): the EDGE freeze lifts area by area

DOMAIN's remaining areas take about 8 h, so the EDGE freeze from R1 lifts now, area by area:
- **EDGE may now restructure `do/rpc.ts`:**
  - Move the unary cases into `RpcProtocol.toLayer` handler modules under `do/handlers/<area>.ts`, served through `RpcServer.makeNoSerialization`, for every area DOMAIN has already converted: Settings, Tasks, Deliverables, Surfaces, Visuals, Vault, Guards, Schema, Threads and Mcp, plus any later area as soon as it is on `ryz/full-send`.
  - Leave the cases for unconverted areas in a residual dispatcher, `do/rpc.ts`.
  - Remove the `domain.runSync` wraps for every case it moves.
- **EDGE may now restructure `do/index.ts`:**
  - D2 startup and the 503 `starting` response.
  - Composing the per-DO runtime.
  - Making `agents/harness/pi` (pi-ai, about 1.1 MB) lazy in the harness wiring, which is EDGE's part of D1.
- **DOMAIN, for each later area,** migrates call sites in the residual `do/rpc.ts` or in that area's handler module, whichever holds them, and in `do/index.ts` wiring as call-site edits only.
- **Both lanes:** merge `ryz/full-send` before every `do/` edit, and keep `do/` commits small. The Captain integrates every ~30 min while both lanes are in `do/`.

## Ruling R5 (04:05): rebalancing DOMAIN's queue onto EDGE; the writes budget

EDGE has finished its lane. These areas, which DOMAIN has not started, now belong to EDGE, under the same C7 rules (Context.Service plus layer, `Effect.fn`, typed errors, callers migrated and old classes deleted in the same unit, the area's handler module, its tests green, and its files under the size ceilings):
- `apps/server/src/files/**`
- `apps/server/src/storage/artifacts*.ts` and `storage/artifact-render.ts`
- `apps/server/src/automation/**`
- their tests

DOMAIN keeps:
- memory, mcp (Mcp, Plugins, catalog-store), channels (Threads, email) and runtime
- storage/conversation-storage and storage/Surfaces
- the platform import cycle `runtime/models → DomainRuntime`
- the pi-ai provider catalog lazy load (startup)

**`writes.test.ts`:** the budgets stay (10 rows for an HTTP turn, 18 for a WebSocket turn). DOMAIN cuts rows in its storage: `pi_conversations.active` and per-entry FTS indexing, per `handoffs/edge-needs-domain.md`. EDGE trims its own run-context row. Raising the budget is not approved.
