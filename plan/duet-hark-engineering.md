# Duet and Hark agent engineering plan

## Scope and principles

This plan covers Tock's agent capabilities measured against Claude Duet and Hark while preserving three explicit boundaries:
- Generic MCP only: zero server-specific branches for `t3code`, Composio, or any other MCP server.
- Keep `OpenUI`, `Surface`, and `html_render` intact for now.
- Pause web search and web fetch tools for a dedicated design later.
- Defer security, action gating, external classifiers, and credential hardening to the final pass (listed in the Deferred section at the bottom).

## 1. Generic MCP engine

### Progressive tool discovery (`tock_mcp_tools_fts`)
Today `mcp_discover(server)` dumps every tool's full JSON schema into the conversation (`apps/server/src/runtime/tools.ts:780-796`), which blows 15 to 25 KB of context for any 50+ tool MCP server.

- Create `tock_mcp_tools` + `tock_mcp_tools_fts` (SQLite FTS5) populated when a server connects or refreshes.
- Upgrade `mcp_discover(server?, query?, limit?)`:
  - With no `server` and no `query`: list connected servers and tool counts.
  - With `query`: search `tock_mcp_tools_fts` and return compact `(server, tool, description, readOnly)` hits plus full `inputSchema` only for the top matched tools (default 5).
  - With `server` and no `query`: return compact `(tool, 1-line summary)` list if the server has >10 tools, or full schemas directly if <=10 tools (so small meta-tool routers like Composio work in one hop).

### Generic per-server tool policy
- Add optional `allow_tools_json` and `deny_tools_json` columns on `tock_mcp_servers`.
- Apply filters uniformly in `discoverTools`, `tock_mcp_tools_fts`, and `callTool`.

### Generic async MCP waiting (zero tokens)
- Extend `RoutineStore` with `auto_delete_on_match INTEGER NOT NULL DEFAULT 0`.
- Any long-running async MCP call returning a job or task handle can register a zero-token watcher (`watchKind: "mcp"` or `djs` check-script with `quietIfUnchanged: true` and `autoDeleteOnMatch: true`). Tock hashes the status payload at 0 LLM tokens and wakes the originating channel once when state changes, then auto-deletes the watcher.

### Fix inbound MCP `send_channel_message`
- In `apps/server/src/mcp/server.ts:323-328` and `apps/server/src/do.ts:1563-1576`, resolve `channelId` through `this.threads.session(channelId)` before invoking `chatPrompt` so external MCP clients post to the actual channel instead of spawning orphan sessions.

## 2. Edge-verified push webhooks (Cloudflare Agents pattern)

Replacing polling with push webhooks (Composio Triggers, GitHub, Stripe, Linear) removes Duet's 3-hour batch latency and eliminates 60-second `pollMcpEvents` DO wakes.

```mermaid
sequenceDiagram
    participant Prov as External Provider<br/>(Composio / GitHub / Stripe)
    participant Edge as Worker Edge (/api/hooks/:id)
    participant DO as TockDO
    participant DJS as djs WASM Filter
    participant LLM as Agent Loop

    Prov->>Edge: POST webhook + HMAC signature
    Edge->>Edge: Verify size cap & HMAC-SHA256
    alt Invalid signature or oversized
        Edge-->>Prov: 401 / 413 (0 DO requests, 0 GB-s)
    else Valid
        Edge->>DO: enqueueWebhook(hookId, deliveryId, headers, payload)
        DO->>DO: Check tock_webhook_deliveries dedupe table
        DO-->>Edge: 202 Accepted (fast ack)
        Edge-->>Prov: 202 Accepted
        DO->>DJS: Run filter({ headers, payload }) (0 LLM tokens)
        alt pass == false
            DO->>DO: Record filtered stat, hibernate
        else filter threw error
            DO->>DO: Persist explicit hook error (no silent pass!)
        else pass == true
            DO->>LLM: Route to target channel / triage session
        end
    end
```

- **Stateless edge verification:** Verify HMAC-SHA256 signatures (`crypto.subtle.verify`) and size caps before waking the DO when configured via Worker secret or hook config.
- **Idempotent delivery dedupe:** `tock_webhook_deliveries(hook_id, delivery_id, received_at)` with TTL cleanup prevents duplicate runs on provider retries.
- **Fail-loud filters:** Pass `{ headers, payload }` into `djs.runWebhookFilter`. Delete the silent `{ pass: true }` fallback on missing/broken scripts; record explicit failure state instead.
- **Delete 60-second `pollMcpEvents` loop:** Keep `mcp_watch_event` strictly opt-in with exponential backoff (minimum 5-minute interval) instead of waking the DO 1,440 times per day.

## 3. Memory and indexed cross-chat search

### Fix consolidation and unify state
- Pass `channelId` in `consolidateSessionMemory` so `tock_channel_memory` populates properly.
- Check `settings.memoryPaused` at the top of `consolidateSessionMemory` and in `djs` `tock.memorySave`.
- Add `topic` (`role | people | preferences | projects | channel_rules | other`) to `consolidationSchema` in `apps/server/src/memory/memory.ts`.
- Delete `tock_open_items` everywhere (`tock_tasks` is the single source of truth).
- Add `memory.reset` RPC and tool.
- Delete the silent catch and dummy `"Session X updated (N entries)."` fallback in `consolidateSessionMemory`; record consolidation failures explicitly.

### Hybrid semantic + FTS5 recall (Hark parity)
- Store compact float32/int8 embeddings on `tock_memory_items` (generated via configured embedding provider or Cloudflare Workers AI binding when available; explicit FTS5-only mode when no embedding binding is configured, never silent failure on API errors).
- Combine FTS5 BM25 rank and cosine similarity via Reciprocal Rank Fusion (`RRF`) in `UnifiedMemory.search()` so conceptual queries ("my usual", "the design lead") hit reliably.

### Indexed cross-chat search (`tock_transcript_fts`)
- Replace the brute-force 50-message-per-channel RAM scan in `searchHistory` (`apps/server/src/do.ts:1689-1707`) with `tock_transcript_fts(entry_id UNINDEXED, channel_id UNINDEXED, role UNINDEXED, text, created_at UNINDEXED)` populated atomically when entries commit.

### Per-channel config enforcement
- Apply `channelConfig.model` and `channelConfig.thinkingLevel` in `syncSessionModel` (`apps/server/src/do.ts:1050`).
- Enforce `channelConfig.allowedMcp` and `channelConfig.allowedSkills` at tool execution time, not just prompt rendering.

## 4. Quiet proactivity, MIME email, live outputs, and turn budgets

1. **Hidden triage session for heartbeats:** Route `Ambient Heartbeat` to a dedicated hidden session (`triage:heartbeat`) instead of polluting `ROOT_SESSION`. Skip waking the LLM during configured quiet hours. Post to `ROOT_SESSION` or a topic channel only when creating a task, draft, or notification.
2. **Real routine settlement and DST-safe scheduling:** Link `tock_routine_runs` to the `pi` submission/operation ID and mark `done` or `failed` only when the turn actually settles. Compute next local-time occurrence via `Intl.DateTimeFormat` on each run instead of static UTC cron offsets (`hhmmToUtcCron`) so DST never shifts the Morning Brief.
3. **Clean MIME email parser:** Parse inbound emails (`apps/server/src/channels/email.ts`) to extract clean `text/plain` (or stripped `text/html`), decode quoted-printable/base64 transfer encodings, and store binary attachments in `FileStore` with `@file:<id>/<name>` references instead of dumping 8 KB of raw SMTP headers.
4. **Live Surfaces (Hark Home Panels) and shareable Pages:**
   - Allow a routine to bind a `surface_id` so its zero-token `djs`/MCP script returns JSON-pointer patches applied directly via `SurfaceStore.update()` at 0 LLM tokens.
   - Add optional signed capability tokens on `tock_html_visuals` served at `/p/:token` for shareable read-only Pages.
5. **Async resumable pipelines:** Persist pipeline step state in SQLite, advance via durable completion callbacks instead of a blocking `await` loop, and add `pipeline.resume` RPC/tool to continue past `waiting_approval` steps.
6. **Wire `TurnBudget` and scoped prompts:** Call `guards.startTurn()` on turn start and `guards.noteSpoke()` on assistant output so 1m update, 3m wrap-up, and 5m stop work. Omit visual catalogs and interactive-only tools from background triage and research subagent turns.

## 5. Subtraction checklist (execute first)

- Delete dead tables and 17 incremental migrations (`tock_dev_plugins`, `tock_events`, `tock_open_items`, `tock_thinking`, `LEGACY_TABLES`).
- Delete hardcoded 10-app `INTEGRATIONS` catalog in `apps/server/src/mcp/mcp-catalog.ts` and `mcp_find_app`.
- Delete hardcoded Telegram and custom webhook delivery inside `apps/server/src/scheduling/push.ts` (keep clean Web Push VAPID only).
- Delete silent fallbacks (`looksReadOnly` regex guess, `namer.ts` silent keyword fallback, `consolidateSessionMemory` dummy summary and silent catch, `runWebhookFilter` silent `pass: true`, half-baked HTTP-only `fallbackModel`, swallowed `.catch(() => {})` handlers).

## 6. Deferred final hardening pass (parked until core engine is done)

Track these explicitly for the final pass after core engine work lands:
- Persist run trust/taint (`owner_direct | tainted | background`) in SQLite and propagate across `spawn_subagent`, `pipeline_run`, and DO restarts.
- Block `send_email` / `reply_email` in background turns; fix missing `await` on `isToolReadOnly` in `callOpenUITool` (`do.ts:1442`).
- Add external Action-Intent classifier and 2-tier Sensitive-Info/DLP classifier outside the task model.
- Restore non-blocking approval queue (`tock_pending_actions`) + user standing approval rules.
- Add `vault.redact()` and binary checks in `djs` (`tock.memorySave`, `tock.readFile`), SSRF guards, and `OAuthStore` DCR rate-limit / SQL `LIKE` escaping.
- Add 3-variant (innocent / injected / tempting overreach) security eval suite.
