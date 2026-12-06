# Parallel workstreams and execution graph

We execute independent workstreams in parallel across isolated git worktrees (each run in a T3 thread on Gemini 4 Neon Medium, using DeepSeek v4.1 Flash High on Pi for subagents). The main session stays on Gemini 4 Neon High to coordinate, review diffs, integrate branches cleanly, and run end-to-end verification.

## Execution topology

```mermaid
flowchart LR
    BASE["Base branch<br/>t3/tock-duet-hark-architecture-audit<br/>(old .md removed + plan/ committed)"]

    BASE --> W1["Thread 1: Subtraction & Clean v1 Schema<br/>worktree: subtraction-schema"]
    BASE --> W2["Thread 2: ConversationSqliteStorage<br/>worktree: pi-sqlite-storage"]
    BASE --> W3["Thread 3: WS Hibernation & Cost Budgets<br/>worktree: ws-hibernation"]
    BASE --> W4["Thread 4: Generic MCP + Push Webhooks<br/>worktree: mcp-webhooks"]
    BASE --> W5["Thread 5: Memory, FTS, Quiet Proactivity & MIME<br/>worktree: memory-proactivity"]

    W1 & W2 & W3 & W4 & W5 --> MERGE["Main Session Integration<br/>Merge branches, resolve do.ts/schema.ts,<br/>run /no-comments + full bun run check + budget tests"]
```

## Workstream ownership and file boundaries

To minimize merge conflicts, each workstream owns its primary modules and tests cleanly:

| Thread | Branch / Scope | Primary Files Owned | Verification Proof |
|---|---|---|---|
| **Thread 1: Subtraction & Clean Schema** | Delete dead tables (`tock_dev_plugins`, `tock_events`, `tock_open_items`), collapse 17 migrations into canonical v1 DDL, delete hardcoded `INTEGRATIONS` catalog (`mcp-catalog.ts` + `mcp_find_app`), delete hardcoded Telegram/webhook in `push.ts`, remove silent fallbacks (`looksReadOnly`, dummy memory summary, silent webhook `pass: true`, HTTP-only `fallbackModel`, swallowed `.catch(() => {})`). Keep `OpenUI`, `Surface`, and `html_render` untouched. | `apps/server/src/db/schema.ts`, `apps/server/src/mcp/mcp-catalog.ts`, `apps/server/src/scheduling/push.ts`, `apps/server/src/channels/namer.ts`, `apps/server/src/memory/memory.ts` (open items removal), related tests. | `bun run check` + server Vitest suite green; zero references to deleted tables or fallbacks. |
| **Thread 2: `ConversationSqliteStorage`** | Build 4-table `WITHOUT ROWID` per-conversation SQLite `Storage` for `@earendil-works/pi-durable` (`pi_meta`, `pi_conversations`, `pi_entries`, `pi_conv_state`) with ephemeral RAM `pi.live`, bounded LRU cache, and atomic `tock_transcript_fts` indexing. Delete `JournalStorage` monolithic RAM checkpointing. | `apps/server/src/db/conversation-storage.ts`, `apps/server/src/db/journal.ts` (removed/replaced), `apps/server/test/conversation-storage.test.ts`. | Official `@earendil-works/pi-durable` `storage-conformance` suite passes 100%; write/read budget test proves O(1) cold wake with 200+ threads and <=8 writes/turn. |
| **Thread 3: WebSocket Hibernation & Cost Gate** | Replace `server.accept()` + eternal `Effect.runFork(RpcServer)` with Cloudflare WebSocket Hibernation (`ctx.acceptWebSocket`, `webSocketMessage`, `webSocketClose`, `setWebSocketAutoResponse` ping/pong, `serializeAttachment`), commit-boundary `ChatLog`/`StepLog` reduction, idle outbound MCP disconnect, and turn-count memory consolidation. | `apps/server/src/ws/rpc.ts`, `apps/server/src/runtime/chatlog.ts`, `apps/server/src/runtime/steps.ts`, `apps/server/src/do.ts` (WS/hibernation wiring), `apps/server/test/cloudflare-budget.test.ts`. | `writes.test.ts` + new `cloudflare-budget.test.ts` pass; verified <=6 rows single turn, <=14 rows 5-tool turn, 0 idle writes, hibernatable WS flow. |
| **Thread 4: Generic MCP + Edge Push Webhooks** | Build `tock_mcp_tools_fts` progressive tool discovery, per-server `allowTools`/`denyTools`, `autoDeleteOnMatch` zero-token watchers, inbound MCP `send_channel_message` channel-ID fix, and edge-verified HMAC-SHA256 push webhooks with durable `(hook_id, delivery_id)` dedupe + fail-loud `{ headers, payload }` `djs` filters. Remove 60s `pollMcpEvents` default loop. | `apps/server/src/mcp/mcp.ts`, `apps/server/src/mcp/server.ts`, `apps/server/src/webhooks/` (new module), `apps/server/src/index.ts` (edge webhook verification), `apps/server/test/mcp-webhooks.test.ts`. | Unit + DO tests cover 100-tool FTS search, `allowTools`/`denyTools`, HMAC accept/reject at edge, duplicate delivery dedupe, fail-loud filter errors, inbound MCP channel routing. |
| **Thread 5: Memory, Proactivity, MIME Email & Pipelines** | Fix `consolidateSessionMemory` (`channelId`, `memoryPaused`, `topic`), add `memory.reset`, hybrid FTS5 + embedding RRF search, `tock_transcript_fts` `searchHistory`, hidden triage heartbeat + quiet-hour skip + DST-safe scheduling + real routine settlement, clean MIME email parser (attachments to `FileStore`), routine-bound zero-token Live Surfaces, signed shareable Pages `/p/:token`, async resumable pipelines, wired `TurnBudget`, and per-channel config (`model`/`thinkingLevel`/`allowedMcp`/`allowedSkills`). | `apps/server/src/memory/memory.ts`, `apps/server/src/channels/email.ts`, `apps/server/src/scheduling/routines.ts`, `apps/server/src/scheduling/pipelines.ts`, `apps/server/src/runtime/guards.ts`, `apps/server/src/persistence/visuals.ts`, `apps/server/test/proactivity-memory.test.ts`. | Full Vitest suite covering hybrid recall, transcript FTS, DST scheduling, quiet-hour skip, MIME multipart + base64 extraction, pipeline pause/resume, live surface patching, shareable page tokens, and `TurnBudget` triggers. |

## Shared rules for every implementation thread

1. Read `poteto-mode/worker.md` first and apply `poteto-mode` principles (`subtract-before-you-add`, `outcome-oriented-execution`, `prove-it-works`) plus `typescript-best-practices` and `/no-comments` before final handoff.
2. Use DeepSeek v4.1 Flash High on Pi (`delegate_task` with `providerInstanceId: "pi"`, `model: "opencode-go/deepseek-v4.1-flash"`, `options: { thinking: "high" }`) when delegating subagent work.
3. Never build web search/fetch tools, never special-case `t3code` or Composio, never delete `OpenUI`/`Surface`/`html_render`, and defer security/classifier work.
4. No silent fallbacks, no backward-compatibility shims. Fail loudly with explicit typed errors and durable state.
5. Verify against real tests (`bun run --cwd apps/server test` and `bun run check`) and commit clean, minimal diffs on the worktree branch.
