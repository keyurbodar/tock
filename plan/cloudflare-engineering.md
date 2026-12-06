# Cloudflare Workers and Durable Objects engineering

## Platform mechanics and real limits

Understanding exact Cloudflare billing eliminates free-tier surprises:

1. **CPU time is not wall-clock time.** Waiting on `fetch()` (LLM streaming, MCP calls, outbound webhooks) consumes 0 ms of CPU time. A 60-second streaming response uses roughly 2 to 4 ms of CPU.
2. **Worker vs. Durable Object CPU limits.** The 10 ms Free Tier CPU cap applies to stateless Worker invocations. Durable Objects have a 30-second default active CPU cap per request or alarm.
3. **DO compute duration is fixed-RAM wall-clock billing.** Every awake Durable Object bills at a fixed 128 MB (`0.125 GB`) per second, regardless of actual heap usage.
4. **Workers Free Tier daily quotas:**
   - Durable Object duration: 13,000 GB-s/day (`104,000` active DO-seconds/day, or `28.88` DO-hours/day).
   - SQLite rows written: 100,000 rows/day.
   - SQLite rows read: 5,000,000 rows/day.
   - Requests: 100,000/day. Hibernated WebSocket messages bill at a 20:1 ratio; outgoing messages and auto-response pings are free.
   - Isolate memory: 128 MB hard limit.

## Five verified leaks causing free-tier exhaustion today

1. **Non-hibernating WebSockets (`apps/server/src/do.ts:348`, `apps/server/src/ws/rpc.ts:180`).**
   `server.accept()` feeds an eternal `Effect.runFork(RpcServer.make(...))` fiber. One idle browser tab keeps `TockDO` awake 24 hours a day: `86,400 s * 0.125 GB = 10,800 GB-s/day` (83% of the entire free tier for one idle tab).
2. **Idle eviction blockers (`apps/server/wrangler.jsonc:6`, `apps/server/src/do.ts:701,1829`).**
   `durable_object_io_tasks_prevent_eviction`, persistent `MCPClientManager` SSE connections, 60-second `pollMcpEvents` alarms, and 300-second post-send `consolidateMemory` timers keep the DO awake after tabs close.
3. **Monolithic RAM `JournalStorage` (`apps/server/src/db/journal.ts:48-161`).**
   `JournalStorage` subclasses `MemoryStorage`, keeping every conversation and message ever written in DO RAM and writing the entire owner database into `pi_checkpoint_part` on eviction or every 256 flushes. Cold wakes parse the entire multi-megabyte JSON blob, spiking CPU and heading toward the 128 MB OOM cliff.
4. **Full-table `SELECT *` caches and `NOT IN` table-scan prunes.**
   Nine stores (`ThreadIds`, `TaskStore`, `DeliverableStore`, `SurfaceStore`, `SkillStore`, `RoutineStore`, `PipelineStore`, `ReportLedger`, `Vault`) load entire tables into JS Maps on cold start. Six stores run `DELETE ... WHERE id NOT IN (SELECT ...)` on writes, scanning full tables every time.
5. **Write amplification on multi-tool turns.**
   `StepLog` writes one row per thinking block, tool call, and message (`apps/server/src/runtime/steps.ts:96-98`). `ChatLog` appends on intermediate live transitions (`apps/server/src/runtime/chatlog.ts:87`). `onView` serializes the full streaming message with `JSON.stringify` on every delta (`apps/server/src/do.ts:453`).

## Target resource budget

| Resource | Free daily limit | Current Tock | Target Tock | Reduction |
|---|---:|---|---|---:|
| DO duration (GB-s) | 13,000 | 10,800 to 16,000+ | 20 to 150 | ~100x |
| SQLite rows read | 5,000,000 | Thousands per wake | 10 to 30 per wake | ~50 to 100x |
| SQLite rows written | 100,000 | 50 to 150+ per tool turn | 3 to 8 per turn | ~15 to 25x |
| DO requests | 100,000 | 1,500+ (polling + timers) | 50 to 300 | ~10 to 30x |
| DO heap RAM | 128 MB | Unbounded (full history) | Bounded O(1), 5 to 15 MB | Never OOMs |

## 1. WebSocket Hibernation architecture

Replace `server.accept()` and the eternal `RpcServer` fiber with Cloudflare's native Hibernation API:

- Accept sockets via `this.ctx.acceptWebSocket(server, [ownerTag])`.
- Store per-socket metadata (`owner`, `subscribedThreadId`, `streamSeq`) via `ws.serializeAttachment(...)` so subscriptions survive DO hibernation with zero in-memory maps.
- Register `this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"))` in the constructor so keep-alive heartbeats resolve at the edge with 0 GB-s and 0 DO wakes.
- Dispatch incoming frames statelessly inside `async webSocketMessage(ws, raw)` using `@tock/protocol` schemas. Broadcast streaming deltas directly to `this.ctx.getWebSockets(threadTag)`.
- Disconnect idle outbound `MCPClientManager` connections after an idle grace period (30 seconds with no active turn) so open SSE sockets do not pin the DO awake.

```mermaid
sequenceDiagram
    participant Tab as Browser Tab
    participant Edge as Cloudflare Edge
    participant DO as TockDO (Hibernatable)

    Tab->>Edge: ping (every 30s while idle)
    Edge-->>Tab: pong (auto-response, DO stays asleep = 0 GB-s)
    Tab->>Edge: chat.send frame
    Edge->>DO: wake → webSocketMessage(ws, frame)
    DO->>DO: Load active thread only (~25 rows)
    DO-->>Tab: Stream ephemeral deltas (0 SQLite writes)
    DO->>DO: Commit turn boundary (~5 SQLite writes)
    DO-->>Edge: Close idle MCP sockets → hibernate (0 GB-s)
```

## 2. Direct per-conversation SQLite (`ConversationSqliteStorage`)

`@earendil-works/pi-durable`'s built-in SQLite adapter creates 9 tables and 16 secondary indexes and writes every `pi.live` streaming delta to `document_revisions` (300 to 500+ rows/turn). `JournalStorage` solved writes by holding everything in `MemoryStorage` RAM and writing monolithic checkpoints.

`ConversationSqliteStorage` solves both:

1. **Ephemeral `pi.live` stays strictly in RAM.** Streaming token deltas and tool spinner slots live in an in-memory `Map<ConversationId, StoredDocument>` and never touch SQLite.
2. **Four `WITHOUT ROWID` tables partition durable state by `conversation_id`:**

```sql
CREATE TABLE pi_meta (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  next_id   INTEGER NOT NULL,
  next_seq  INTEGER NOT NULL
) STRICT;

CREATE TABLE pi_conversations (
  id         INTEGER PRIMARY KEY,
  owner_task INTEGER,
  active     INTEGER NOT NULL DEFAULT 0,
  record     BLOB NOT NULL
) STRICT;

CREATE TABLE pi_entries (
  conversation_id INTEGER NOT NULL,
  id              INTEGER NOT NULL,
  commit_seq      INTEGER NOT NULL,
  head            INTEGER,
  record          BLOB NOT NULL,
  PRIMARY KEY (conversation_id, id)
) WITHOUT ROWID, STRICT;

CREATE TABLE pi_conv_state (
  conversation_id INTEGER PRIMARY KEY,
  state           BLOB NOT NULL
) WITHOUT ROWID, STRICT;
```

```mermaid
flowchart LR
    subgraph RAM["DO RAM (Bounded LRU, max 8 threads)"]
        LIVE[pi.live Map<br/>0 SQLite writes]
        CACHE[Active Thread Cache]
    end
    subgraph SQL["DO SQLite (Co-located, ~0.05ms)"]
        META[pi_meta: 1 row]
        CONV[pi_conversations: active=1 scan]
        STATE[pi_conv_state: 1 row per thread]
        ENTRIES[pi_entries: WITHOUT ROWID append-only]
        FTS[tock_transcript_fts: same-tx index]
    end
    CONV -- "cold wake: WHERE active=1" --> CACHE
    CACHE -- "boundary flush: +entries, +1 state row" --> ENTRIES & STATE
    ENTRIES -- "same transaction" --> FTS
```

- **Cold wake:** Reads `pi_meta` (1 row) + `pi_conversations WHERE active = 1` (0 to 3 rows). Opening Thread #742 loads only `pi_conv_state` for `(0, 742)` and `pi_entries WHERE conversation_id = 742`. Cost stays constant whether the owner has 10 threads or 10,000 threads.
- **Warm turn:** 200 streaming deltas write 0 rows. Committed entries append 1 row each to `pi_entries` with zero secondary indexes. Tasks, submissions, and durable docs coalesce into 1 `pi_conv_state` row per commit boundary.
- **Conformance proof:** Run `@earendil-works/pi-durable`'s built-in `storage-conformance` suite directly against `ConversationSqliteStorage` in Vitest.

## 3. Direct indexed SQLite and true durability

1. **Remove eager `SELECT *` caches.** DO SQLite runs in-process at ~0.05 ms per query. Replace full-table JS Maps with indexed point queries; cache only tiny single-row config (`tock_settings`, `tock_memory_core`).
2. **Replace `NOT IN` table-scan prunes.** Use indexed cutoff deletes (`WHERE rowid <= (SELECT rowid FROM ... ORDER BY rowid DESC LIMIT 1 OFFSET N)`) triggered only every 64 inserts.
3. **Commit-boundary chat logging only.** Drop per-block writes in `tock_steps`; attach finalized step timing metadata to committed entries. Append `tock_chat_events` only on committed turn boundaries.
4. **Persist all runtime state in SQLite.** Move `pending_asks` (`answered`, `answered_at`, `reminded`), active run context (`last_user_query`, `last_visual_context`), routine run settlement (`operation_id` link), and resumable pipeline state into SQLite. Derive client `placements` from `pi` submission `requestId`.
5. **Batch memory consolidation without extra DO wakes.** Replace the 300-second alarm scheduled on every `chat.send` with a turn-counter threshold (consolidate every N messages while the DO is already awake, or piggypacked on thread switch).
6. **Clean v1 schema reset.** Replace the 17 incremental migrations and scattered `CREATE TABLE` calls with one canonical v1 DDL in `apps/server/src/db/schema.ts`.

## 4. Automated Cloudflare cost gate

Add `apps/server/test/cloudflare-budget.test.ts` enforcing hard assertions in CI:
- Warm single-reply turn: `<= 6` rows written.
- Warm 5-tool turn: `<= 14` rows written.
- Cold wake with 200 seeded threads: `<= 40` rows read.
- Idle 2-second window after turn settlement: `0` rows written and `0` active timers/handles blocking hibernation.
