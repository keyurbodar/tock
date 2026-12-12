# Backend and connectivity audit · 12 December 2026

Baseline `be5c6e73` · Local checkout · Bun 1.4.4, Node 26.13.1, workerd 1.20261123.1

**Release judgment.** The baseline passed 2,231 tests. Additional failure cases still reproduced a stale socket after sign-out, eight jobs for one webhook, and a deployment proceeding after a stored key could not be read. The changes here address those cases. The largest remaining risks are interrupted writes across services, deployment readiness and backup recovery. Do not infer zero production incidents from a local pass.

**Initial audit scope.** Traced the web connection supervisor, sync and gateway through the control Worker, deploy jobs, shared protocol, backend HTTP, WebSocket replay, owner Durable Object, SQLite, attachments, email and webhooks. Reviewed selected backup, provider, plugin, scheduling and CI paths. Ran repository checks and the local reconnect scenario. The initial pass used local fixtures. See the release verification below for the subsequent live checks. No customer session, production database migration, provider call, mail delivery or multi-region load test was used. This is a risk-based source and runtime audit. It does not certify every code path, dependency or deployment.

## Changes and evidence

Paths below are relative to the repo. Web refers to `apps/web-react/src/backend` (or its sibling directories `lib` and `state`), control to `apps/control-plane/src` and server to `apps/server/src`. “Reproduced” means a focused test failed on the earlier implementation and passed after the change. Other rows describe source findings with new or existing checks.

| Area and evidence | Before | After in this checkout | Where to verify |
|---|---|---|---|
| Identity change · reproduced | Sign-out only woke a waiting retry. An open socket stayed Connected at generation 1. | Sign-out, a different owner or removal/change of backend interrupts the dial or session. A matching sign-in gets a new generation. | Web `ConnectionSupervisor.ts` and its test, “retires a live socket” |
| Health body · reproduced | The 8 s timer ended at headers. A stalled body held the checking phase. | The same deadline includes JSON decoding and 426 responses. Timeouts enter backoff. | Web `ConnectionSupervisor.test.ts`, “stalled health body” |
| Late sync | Detached refresh could repopulate config after logout. | Recheck the current signed-in user before publishing. This only guards local state. See R4 for browser cookies. | Web `BackendSync.test.ts` |
| Storage failure | Getting the storage object was guarded, but a failed get, set or remove could prevent the memory update. | Storage is best effort. In-memory connection state still updates. A rejected delete can leave an old disk entry. | Web `BackendConfig.test.ts` |
| Onboarding answers | An empty 200 object counted as success. A transient fault became a platform fault. | Require explicit success on onboarding calls and preserve the shared fault category. | Web `ControlPlane.test.ts` |
| Compatible readiness · reproduced | A v5 health response passed the v4 deploy gate. Status was ignored if JSON decoded. | Require HTTP 200 and identical protocol. DNS requires successful HTTP and an A record. A mismatch still presents as health pending. | Control `Reachability.ts`, `test/control-plane.test.ts` |
| Backend record · reproduced | Unreadable stored secrets were treated as an absent record. Reconnect could seed a new key. | Fail the upload step before sending the Worker package. The test checks that the upload count does not grow. | Control `ConnectJob.ts`, “previous backend record” |
| Abandoned connect · reproduced | Account choice had no cleanup alarm. | New choices expire after 24 h, matching failed jobs. Completion clears job secrets with the final state write. Old dormant jobs with no scheduled alarm are not retroactively swept. | Control `ConnectJob.ts`, “expires abandoned account choices” |
| Upload contract · reproduced | R2 health and deploy metadata promised 100 MiB, HTTP accepted 30. Without R2 the edge could buffer 30 before rejecting above 4. | Report and enforce 30 MiB with R2 and 4 MiB inline. Clamp older control records on read. No increase to actual R2 capacity. | `packages/protocol/src/backend.ts`, server `http/files.ts`, control `Backends.ts`, `edge-contracts.test.ts` |
| Body accounting | Control read a whole string and counted characters. Vitals read the whole body to log 512 characters, returning 204 even for 8,193 bytes. | A shared streaming reader stops past 64 KiB for control JSON and 8 KiB for vitals. Oversize returns 413. No variadic spread of all chunks. | `packages/protocol/src/capped-body.ts`, control `test/health.test.ts`, server `test/edge-contracts.test.ts` |
| Webhook race · reproduced | Eight parallel copies of one ID queued eight jobs with the in-memory scheduler. | One job, seven duplicates. Serialize the check, scheduler call and marker write per owner. Authentication and actual processing stay outside the lock. | Server `automation/Webhooks.ts`, `test/webhooks-delivery.test.ts` |
| Email recovery · reproduced | A failed model setup left the Message-ID marked delivered. A retry caused zero wakes. Concurrent parses could both insert. | Release the claim on pre-wake failure and recheck the ID under a short lock. One wake on retry and one record for concurrent copies. | Server `channels/Email.ts`, `test/email-channel.test.ts` |
| Subscription compaction · reproduced | A fifth distinct app-event subscription silently displaced the first. | Evicted subscriptions receive a terminal Exit once so the stream can restart. | Server `do/ws-codec.ts`, `test/hibernation-recovery.test.ts` |
| Session inventory failure | A failed list was interpreted as an empty busy set. The idle sweep could settle active chats. | Preserve known running sessions and skip the sweep when inventory is unknown. Limit background summary concurrency to three per invocation. | Server `do/SessionList.ts`, `test/session-list.test.ts` |
| Sidebar reads | Repeated heartbeat, subagent and binding lookups, then hydrated all archived rows. | One heartbeat query plus batches of 512 IDs. SQL computes the boundary and filters before hydration. Deleted bindings stay deleted and tied timestamps stay on one page. | Server `channels/sidebar-sql.ts`, `channels/Threads.ts`, `test/settle.test.ts` |

The 8 KiB vitals limit, 24 h abandoned-choice window, batch size of 512 and summary concurrency of three are implementation choices. Revisit them with actual payload and queue distributions. The upload correction uses the previous enforced ceiling.

## Today versus after

The benchmark runs in-memory Bun SQLite with the repository thread table, 128-character previews, unique settle times, no missing bindings and 15 rotating samples per case. Each run checks the same visible IDs and older count. Cold and warm refer to the **old session-to-thread map**. The warm simulation omits its SQL lookup. Both use warmed prepared statements. Timings include SQLite result materialization, local loops and batch JSON serialization. They exclude the harness call, Effect layers, schema encoding overhead, watch startup, summary generation, rendering and network. The old queries are frozen in the script and the new queries are imported from the server.

| History | Sessions | Before cold ms | Before warm ms | After ms | Interpretation |
|---|---:|---:|---:|---:|---|
| Archived | 100 | 0.217 | 0.152 | 0.133 | Small absolute difference |
| Archived | 1,000 | 2.062 | 1.378 | 0.779 | 43% lower than warm |
| Archived | 10,000 | 20.799 | 13.517 | 7.453 | 64% lower than cold and 45% lower than warm |
| Active | 100 | 0.215 | 0.147 | 0.164 | 0.017 ms slower than warm in this sample |
| Active | 1,000 | 2.058 | 1.353 | 1.231 | 9% lower than warm |
| Active | 10,000 | 21.036 | 12.659 | 11.666 | Full active result still dominates |

At 10,000 ordinary, already-bound sessions the inventory check goes from 20,000 warm or 30,000 cold SQL calls to **21**. The separate archive reads return one boundary row and 25 full rows instead of 10,000 timestamps and 10,000 full rows. Equal timestamps can increase the 25. The database still does indexed probes per ID. These are statement counts, not billing estimates.

The local query plan shows covering indexes for both membership checks. The archive cutoff still scans threads and sorts into a temporary B-tree. The list still scans. A partial index on the archived subset ordered by `COALESCE(settled_at, 0) DESC, id ASC` is worth testing once migrations are supported. Compare query plans, inserts and archive updates with realistic distributions before adding it. [SQLite query plan guide](https://www.sqlite.org/eqp.html)

### More failure cases and fixes

| Area | Before | After and evidence |
|---|---|---|
| Deployment probes · reproduced | A 502 reading Worker settings returned deploy success. Loss of R2 during redeployment could publish a Worker without its existing bucket. | Both deploy paths require a successful settings read or HTTP 404 with Cloudflare error 10007. For the same recorded Worker with R2, check the [named bucket directly](https://developers.cloudflare.com/api/r2/buckets/methods/get/) before upload. A false discovery hint cannot disable existing storage. The token route returns 503 on an outage and the OAuth job stops at upload. See control `test/control-plane.test.ts`. |
| Reconnect after repair | A subscription forced to repair a gap asked for a full snapshot on every subsequent reconnect. | Force a snapshot until one is accepted, then send the current cursor. Ignore old subscription generations. See web `state/chat-resubscribe.test.ts` and `state/boot-subscribe.test.ts`. |
| Browser history cache | A prepend could look like a tail append. Cached data lost the history boundary and late history could cross a stream change. | Store the window, replace a changed anchor, preserve a longer or newer cache and reject late pages with a mismatched stream or cursor. See web `lib/storage-worker.test.ts` for write decisions. A shorter same-stream view still waits for a complete view before updating the persisted cursor. |
| Large chats | Preparing one snapshot or tool result copied every visible entry. | Scan backward for the public window plus one entry, or find one visible record. Compare against the original implementation with hidden entries, missing cursors and large bodies in server `test/stream-window.test.ts`. The harness still retrieves the raw transcript. |
| Memory and tools | Deleting by unindexed full-text search (FTS) fields repeated a scan for every removed item. Restore could leave embeddings for old text. | Delete sets in one pass for reset, topic removal and tool pruning. Restore matches row IDs in one scan, keeps the last input per ID and clears changed embeddings. See `rpc-memory`, `mcp-tool-index` and `files-backup-spec` tests. |
| File search | Fresh files ran a redundant index delete. Delayed extraction could recreate search data after deletion. | Skip the scan on a new ID. Require a successful metadata update before indexing extracted content. See server `test/scale-storage.test.ts`. |
| Workspace | Grep materialized all matching files and split every line. Search sorted full bodies before ranking again. At the configured maximum, 500 × 512 KiB is 250 MiB of input. | Iterate SQL results, copy short excerpts and stop grep at the requested cap. Search still scans everything to rank by score and recency. See `test/scale-storage.test.ts` for CRLF, blank lines, ordering and early exit. No peak heap figure was measured. |
| Deployment assets | Old hashed assets downloaded serially. | Deduplicate each generation, download up to four concurrently and wait for the batch on failure. See `scripts/asset-history.test.ts`. Check peak memory before increasing concurrency. |

### Measured local work

The [scale benchmark](../scripts/bench-scale.ts) uses Bun SQLite 3.53.4 in memory and synthetic data. Times are medians of nine samples after one warm-up. Some fast operations are batched. Mutating SQL trials check results then roll back outside the timer. These measurements isolate parts of a request. They exclude network, persistence, provider time and UI work. The SQL fixtures model the production statements. Real Worker tests separately cover correctness.

| Operation | Baseline ms | Changed ms | What changed |
|---|---:|---:|---|
| Reset 500 of 5,000 memory items | 292.64 | 2.60 | One FTS scan |
| Restore 500 of 5,000 items, FTS portion only | 301.03 | 2.78 | Delete by row ID |
| Remove 250 of 2,000 tools | 61.35 | 0.71 | One cleanup per server |
| Add one new search row among 100,000 files | 14.28 | 0.0066 | Skip redundant delete |
| Prepare snapshot from 60 raw entries | 0.0091 | 0.0104 | Slight overhead on short inputs |
| Prepare snapshot from 100,000 raw entries | 4.94 | 0.0088 | Project just the visible tail |
| Find last public entry in 100,000 | 5.20 | 2.79 | Still a linear scan |
| Grep 500 × 64 KiB, first line matches, cap one | 92.39 | 0.029 | Stop after first row |
| Same grep, no match | 94.00 | 17.37 | Read all rows without splitting every line |

**Wire and cache limits.** In a synthetic idle chat with 60 entries of 4,096 characters, the encoded snapshot plus sync is 248,357 bytes and sync alone is 72 bytes, before compression. This saving applies only when a valid cursor has no pending delta. A separate structured-clone experiment took 4.23 ms for 10,000 entries and 0.0027 ms for two. That second change is a proposal. The app still sends the whole window to the storage worker. Before sending deltas, have the worker verify the expected prefix and return a full-write request on a stale base or competing tab.

### Index experiments only

No production schema changed. In an isolated local Durable Object with 10,000 files, an index on `(session_id, created_at DESC)` reduced one sparse lookup from **10,000 rows read to 2**. Building it recorded **10,001 writes**. This is a 5,000× reduction in the read counter for that fixture. It does not predict request latency. The [Worker test](../apps/server/test/scale-storage.test.ts) checks result equivalence and indexed reads. See [Cloudflare SQL counters](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/).

Separate Bun trials used 100,000 rows per table. Storage is the change in occupied SQLite pages. Each append adds 10,000 rows inside a rolled-back savepoint.

| Candidate | Query ms before → after | Build ms | Extra bytes | Append ms before → after |
|---|---:|---:|---:|---:|
| Files by sparse session, newest first | 18.55 → 0.0011 | 31.61 | 1,798,144 | 11.84 → 16.79 |
| Entries by ID alone, hit halfway | 4.65 → 0.0009 | 31.35 | 1,060,864 | 33.46 → 34.55 |
| Live email aliases, 1% populated | 3.17 → 0.0008 | 7.57 | 24,576 | 14.38 → 14.69 |
| Archive page, all archived | 33.29 → 0.037 | 28.47 | 1,937,408 | 14.61 → 19.10 |

Prioritize by observed query frequency. A busy file session already took 0.035 ms and a conversation-scoped entry lookup took 0.0011 ms before indexing. Prefer scoped lookups where the caller has the conversation ID. Check ID uniqueness and ordering before changing any unscoped lookup. For sparse sessions measure read savings against the extra writes on every upload. Stage indexes individually through R8 and compare cold-start cost, write latency and storage on existing owners.

## Remaining work in priority order

P1 means data, delivery or availability can be affected under a specific failure. P2 means latency, capacity or diagnosis degrades. These are code-path risks and proposals. No production frequency is assumed.

| ID | Today and evidence | Proposed change and acceptance test |
|---|---|---|
| R1 · P1 | Control `index.ts` deploy writes D1 before checking readiness. It can answer ok with healthy false. Web `ControlPlane.ts` discards that flag and times out after 35 s while `Cloudflare.ts` allows 120 s for upload alone. | Route token deploys and upgrades through the resumable job used by OAuth. Persist candidate and active separately. Confirm expected release, protocol, capability and authenticated read before promotion. Simulate a 45 s upload, old release, wrong key and delayed DNS. One deploy should resume across reload and report the real failing stage. For in-place updates retain a rollback version. |
| R2 · P2 | New deployments still intentionally fall back to inline storage if R2 cannot be detected. Account previews still conflate an unknown Worker with an existing one. A recorded R2 binding is now protected. | Surface unknown separately from disabled in account discovery. Retry within a deadline and explain fallback. Exercise plan denial, 429, missing bucket and stale hints with a real test account. Confirm the 10007 response for a missing Worker on each supported grant. |
| R3 · P1 | Jobs deduplicate one OAuth code. Different codes or concurrent upgrades can still race refresh-token rotation and last-writer-wins backend records. A pending job can complete after disconnect. | Serialize promotion per owner and target. Use monotonic generation plus conditional D1 updates. Increment on disconnect. Race two upgrades and a late verify against disconnect. Stale work must not overwrite the winner or reconnect the account. |
| R4 · P1 | Web `BackendSync.ts` guards local writes. A late browser response may still apply a Set-Cookie. `GatewaySession.ts` issues a seven-day sealed session. Clearing one browser cookie does not invalidate all issued sessions. | Coalesce refreshes per identity, cancel stale requests and version gateway grants. Choose a revocation window and measure edge cost. Test two tabs, delayed answers, switching owners and offline logout. Preserve a fast path for ordinary reads. |
| R5 · P1 | Server `Webhooks.ts` still schedules and records in separate operations. A crash between them can duplicate work. Processing failures are logged after HTTP 202. Email can retain partial attachments and the outcome of an interrupted wake is ambiguous. | Add a durable inbox keyed by source and delivery ID plus an outbox in one local transaction. Use the same operation ID when waking. Record attempts, next retry, outcome and dead letters. Force termination after each boundary and assert one logical turn or a visible recoverable failure. Local locks only cover one running instance. |
| R6 · P1 | `files/Backup.ts`, `backup-export.ts`, `zip.ts` and server `index.ts` collect the archive in memory. Export does not enforce restore's 10 MiB wire, 50 MiB expanded, 2,000-entry and ratio limits. Workspace alone permits 500 × 512 KiB. | Share an export/import manifest budget and preflight restore compatibility. Stream or split large archives with a versioned manifest. Round-trip compressible, incompressible and many-small-file fixtures. Reject unsupported archives clearly before reporting success. |
| R7 · P1 | `http/files.ts` writes R2 then registers metadata. Lost replies make blind deletion unsafe. `Files.ts` deletes the object first and later removes metadata. Uploads retain chunks and concatenate them. | Reserve an idempotent upload ID, stream a bounded object, finalize metadata and reconcile stale reservations. Tombstone before delete. Test a lost response after commit, missing object, retry and simultaneous near-limit uploads. Require zero missing committed objects and bounded orphan age. |
| R8 · P1 | `storage/Schema.ts` creates version 1 once and rejects other versions. Adding DDL to the initialization list alone misses existing owners. Connect job saves and alarm scheduling also occur in separate awaits. | Introduce forward-only, repeatable migrations with an old-database fixture and rollback-compatible reads. Persist job transition and next wake together where supported, or repair overdue jobs on read. Test eviction after each transition, retry exhaustion and upgrade from real v1-shaped data. |
| R9 · P2 | `platform/Outbound.ts` allows 15 s for headers and two transport retries on reads. Plugin `get` reads text before slicing. `memory/Embeddings.ts` reads response bodies without a local deadline. `Gateway.ts` has no explicit first-byte budget. | Pass one remaining deadline through each non-streaming operation, limit bytes during consumption, preserve cancellation and name DNS, headers, body and decode failures separately. Exercise stalled headers, stalled body and early disconnect. Keep live streams on idle deadlines. |
| R10 · P2 | `ConnectionSupervisor.ts` starts a detached sync per no-session result. Foreground release checks can overlap. Health precedes each dial. A client deadline may expire although a mutation committed. | Single-flight refresh by identity. Include a request ID on writes and expose lookup by ID before retry. Measure health-to-open separately. Experiment with a short-lived last-known-compatible hint only with explicit WebSocket version negotiation and mismatch recovery. |
| R11 · P2 | `SessionList.ts` still enumerates all sessions on list, search and older pages. Several tabs can start the same backfill. `StreamHub.ts` can put a snapshot and replay into one initial frame. | Separate read-only paging from recovery. Maintain busy and summary projections with periodic reconciliation. Deduplicate backfills per session. Bound replay bytes and test slow readers, interrupted replay and tied cursors. Preserve watch-before-snapshot and resume cursors. |
| R12 · P2 | `DoTasks.ts` and `DoWork.ts` resolve waitUntil on fiber exit without inspecting its result. Per-instance warning suppression obscures repeated failures. CI now runs reconnect before layout. It uses synthetic identity and a local gateway. | Report non-interruption exits by task and phase with counts and sampled logs. Add fault injection to scheduled staging runs. Inject the same error ten times, expect ten counter increments and bounded logs. |

Cloudflare documents [at-least-once alarms and finite retries](https://developers.cloudflare.com/durable-objects/api/alarms/). R5 follows the [transactional outbox pattern](https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/transactional-outbox.html) including idempotent consumers. R6 and R7 reflect the [128 MB per-isolate memory limit](https://developers.cloudflare.com/workers/platform/limits/) shared by concurrent requests and the [Workers streaming API](https://developers.cloudflare.com/workers/runtime-apis/streams/).

## Rollout and proof

1. **First release** — run the checks below. Stage a clean install and an existing-owner upgrade. Verify sign-out during handshake, one socket after reconnect, exact upload boundaries, and 24 h account-choice cleanup. Keep unrelated changes independently revertible by subsystem. No schema change is required for the local fixes.
2. **Next release** — instrument and unify deployment, then add migration support and durable delivery. Keep one owner Durable Object as the consistency boundary. Avoid introducing a distributed queue before proving that a local inbox and alarm cannot meet the workload.
3. **Then optimize** — compare similar cohorts by release, history size, cold/warm object and region. Record p50/p95/p99 for health, upgrade, first synced frame, list, reconnect-to-sync and acknowledgement-to-wake. Track duplicate operations, oldest pending age, failed restores, unmatched objects, retries and per-request rows read. Exclude message bodies, identities, tokens and raw provider responses from metric labels.
4. **Proposed rollout gates** — zero wrong-owner sessions, duplicate logical turns and failed supported round trips in fault fixtures. Roll back on any of those or a sustained >10% p95 regression in matched cohorts. Target a 30% lower p95 list time for archive-heavy owners and unchanged active-only latency. These targets need staging and production measurements.

## Reproduction

Run from the repo root with workspace dependencies installed. The reconnect scenario uses a local Worker on port 8804, synthetic Clerk, a local gateway adapter and Chromium. Run it after building. Use only fixture data.

```sh
bun install --frozen-lockfile --ignore-scripts
bun run check
bun run verify:reconnect
bun run bench:sidebar --explain
bun run bench:sidebar --active
bun run bench:scale --explain
bun run --cwd apps/server test test/scale-storage.test.ts --disableConsoleIntercept
```

See [the benchmark](../scripts/bench-sidebar.ts), [reconnect scenario](../scripts/verify-reconnect.ts) and [CI definition](../.github/workflows/ci.yml). The old-checkout comparison is encoded in the benchmark. No live deployment is needed.

## Initial verification record

| Gate | Baseline | Checkout |
|---|---:|---:|
| Web | 321 | 326 |
| Control Worker | 47 | 53 |
| Backend Worker | 709 | 726 |
| Shared client | 1,153 | 1,153 |
| Asset history | 1 | 2 |
| Total passing | 2,231 | 2,260 |
| Initial JS gzip | 326.7 KB | 327.0 KB |
| Worker gzip | 3,545.9 KB | 3,546.8 KB |

The full check exited 0 including workspace typechecks, lint, Knip files/dependencies, build, asset budgets and boot closure. The local reconnect check listed a seeded thread, dropped the socket, displayed reconnection, changed the title over a separate backend connection and observed the new title on recovery without reload. This covers the local path with a simulated gateway. Chromium passed all 19 demo stability rules on the local Worker before the final control-plane and excerpt-copy changes, including 603 pinned streaming frames with zero frames off the end. The exact 4 MiB inline upload round-tripped byte for byte. One byte over returned 413. The R2 boundary used simulated capabilities only. The previous-protocol checkout scenario and production canaries were outside this initial run.

**Diagnostic hygiene.** The passing web tests still attempted six localhost health requests. A temporary Node HTTP trace located the background supervisor in suites testing app state, media and onboarding. Those tests now select the fixture connection layer. The dedicated supervisor tests and local reconnect scenario continue to exercise the real supervisor. Clerk failure simulations use inert script elements plus explicit error events. The server test output still includes workerd teardown and injected failure diagnostics such as the [storage-offline fixture](../apps/server/test/backup-import-failures.test.ts). Build tooling also reports a deprecated Vite option and Effect emits schema-brand suggestions. Track these separately from service failures. Do not globally suppress stderr.

## Release verification after updating to main

The branch was rebased onto `456b8625`, including the new packed backend and Clerk redirect changes. The original test counts above describe the earlier checkout. The updated test run passed **2,263 checks** across web (327), control (55), server (726), client (1,153) and asset history (2).

### Startup and reconnect

Wrangler's startup profiler invokes a nested dry-run deploy. Its outer config flag left that deploy profiling the default development bundle. Passing the config through `--args` selected the shipped split bundle. On the same machine, three-run median local startup was 83.0 ms for the wrong artifact, 52.2 ms for the original split artifact and 22.4 ms after deferring owner initialization. The full release dry run repeated the result at 22.5 ms and passed every gate. The threshold stayed at 30 ms.

The split entry loads about 0.40 MB of static JavaScript across four files, down from 1.68 MB across fifteen. A Durable Object constructs the owner once behind its input gate and forwards RPCs, alarms and socket events. The development entry exposes the owner directly for the domain tests. CI builds the split entry and runs the dropped-socket scenario against it. Full initialization still costs time on the first owner request. A live canary's first socket RPC took 1,091 ms including network and connection setup. This needs separate latency instrumentation.

### Verification matrix

| Environment | Evidence | Limits |
|---|---|---|
| Chromium and local control Worker | 31/31 scenarios passed. Coverage includes offline reload, cached history beyond 64 threads, stale config, blocked and slow Clerk, signed-out sign-in UI, retry, protocol mismatch and resumable connect. The split Worker reconnect test recovered a change made while offline. | Two routed tests disable Chromium navigation preload because it loaded production HTML mixed with local script hashes. The direct-network offline test retains preload. Signed-in browser fixtures simulate identity. |
| Clerk | The production public signing key matched the configured instance. The real sign-in UI opened. A temporary development user and real Clerk session token produced five concurrent authenticated 200 responses against the local control Worker with an empty D1. Sign-out expired the gateway cookie. The session was revoked and the test user removed. | The production instance did not accept an email identifier on a temporary test identity. No existing user's account was used. The signed-in returning-user production walk and Google OAuth completion remain unverified. |
| Cloudflare Workers | Two canary runs, each with four passing scenarios. A fresh Worker served protocol 4, an authenticated WebSocket RPC succeeded, an invalid key received 401, in-place upgrades preserved the key, and an incompatible legacy class survived a rejected update. In the split run both held sockets remained open for the 45-second observation windows. | The control Worker and D1 ran locally with simulated Clerk and OAuth exchange. The backend ran on Cloudflare. The protocol 3 and historical cold-comparison suites require separate fixture bundles and were skipped. An open socket alone does not prove delivery. |
| Live R2 boundary | A separate disposable Worker and bucket confirmed the named bucket lookup, HTTP 201 for 30 MiB of random bytes, matching HEAD length, exact last 1,024 bytes with 206, full byte equality, and 413 for one byte over with no extra metadata. | One sequential run. No durability or concurrent-upload load test. The normal canary refuses R2 to leave existing storage alone. |
| Cleanup | All test Workers, objects and bucket were removed. Account listings confirmed no matching resources remained. Temporary Clerk users were deleted. | No production release, customer Worker upgrade or schema migration. |

Use `bun run deploy --dry-run` for the release gates and packaging. Run `bun run verify:reconnect --split` after building the server. For the browser matrix, serve the built web app with the local control Worker and run `node apps/web-react/e2e/run.ts --origin http://127.0.0.1:8801` with its actual port. The opt-in `bun run --cwd apps/control-plane canary` needs a preconfigured workers.dev subdomain, a test account ID and a scoped token. It creates and deletes real Workers. Supply `CANARY_PREVIOUS_BUNDLES` and `CANARY_BASE_BUNDLES` only for the optional historical fixtures. The Clerk development session and R2 boundary were separate one-off checks.
