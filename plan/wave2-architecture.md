# Wave 2 architecture: Tool diet, single-DO consolidation, `pi-ai` memory & agent UX

## Resolved constraints

1. **No Workers AI.** Delete `WorkersAiBinding`, `createWorkersAiEmbedder`, and `env.AI`. All LLM and memory intelligence runs through `@earendil-works/pi-ai` and Tock's existing `Vault` LLM credentials.
2. **No voice/audio transcription.** Out of scope for now.
3. **No separate multi-tier model routing subsystem.** Keep Tock's existing `settings.model` + `settings.backgroundModel` + per-channel `model`/`thinkingLevel`. Route thread naming and optional background subagents to `backgroundModel` cleanly.
4. **Keep UI-bound card tool names intact.** Preserve `propose_plan`, `draft_message`, and `routine_upsert` so `packages/client/src/tock/turnItems.ts` renders existing cards without frontend changes.
5. **Single-owner BYO DO.** One Cloudflare deployment serves one owner inside one `TockDO` Durable Object. Collapse the second `OAuthStore` DO into `TockDO`.
6. **Out of scope for Wave 2:** frontend/UI changes, web search/fetch tools, visual systems consolidation, and deferred security/classifier hardening.

## Target architecture

```mermaid
flowchart TB
    subgraph EDGE["Cloudflare Worker Edge (Stateless)"]
        R[HTTP + WS Router]
        HV[HMAC Webhook Verifier<br/>whsec_ / GitHub / Stripe / Linear]
        IMCP[Inbound OAuth + /mcp]
    end

    subgraph DO["Single TockDO (1 DO per deployment, hibernatable)"]
        OAUTH[(McpOAuthStore<br/>oauth_clients/codes/tokens)]
        HOOKS[(WebhookStore<br/>tock_webhooks + deliveries + errors)]
        CORE[PiHarness + Native Compaction<br/>beforeCompact -> memory flush]
        PROMPT[Cache-Stable Prompt Pipeline<br/>1. Static Prefix -> 2. Owner Dossier -> 3. Dynamic State]
        TOOLS[Trimmed ~28 Tool Surface<br/>interactive vs background scoped]
        SUB[SubagentPool<br/>ephemeral WS progress + cancel + backgroundModel]
        MEM[(UnifiedMemory<br/>pi-ai keywords + contradiction superseding<br/>+ optional Vault-provider embeddings)]
        SCHED[Scheduler<br/>smart runAt reminders + zero-noise Morning Brief]
    end

    R --> CORE
    HV -->|202 fast ack| HOOKS
    HOOKS -->|durable processWebhook alarm| CORE
    IMCP -->|0 cross-DO hops| OAUTH
    IMCP --> CORE
    CORE --> PROMPT --> TOOLS
    TOOLS --> SUB
    TOOLS --> HOOKS
    TOOLS --> MEM
    CORE -->|beforeCompact| MEM
    SCHED --> CORE
```

## Prompt-cache stability and native compaction

```mermaid
sequenceDiagram
    participant U as User / Trigger
    participant P as Prompt Builder (tools.ts)
    participant C as pi-durable Compaction
    participant M as UnifiedMemory (pi-ai)
    participant LLM as Provider Prompt Cache

    U->>P: New turn
    P->>P: 1. tock_static (100% static instructions, catalogs, DTS)
    P->>P: 2. tock_owner_context (core memory, brief, skills, MCPs)
    P->>M: 3. await renderQueryRecallHybrid(query, channelId)
    P->>LLM: Stable cached prefix + small dynamic tail
    Note over C,M: When thread approaches context threshold
    C->>M: beforeCompact -> consolidateSessionMemory(sessionId)
    M->>M: Pass top-15 active facts w/ IDs -> supersede stale facts + emit keywords
    C->>C: Compact old entries into summary checkpoint (raw kept in pi_entries + FTS5)
```

## Parallel workstreams (Wave 2)

| Thread | Branch | Primary Files Owned | Key Deliverables |
|---|---|---|---|
| **W6: Tool Diet, Prompt Cache, Compaction & Subagents** | `t3/w6-tool-diet-ux` | `apps/server/src/runtime/tools.ts`, `apps/server/src/runtime/subagents.ts`, `apps/server/src/dev/djs.ts`, `apps/server/src/do.ts` (tool/subagent/compaction/namer + `await isToolReadOnly`), `packages/protocol/src/work-log/sentences.ts`, `apps/server/test/wave2-runtime.test.ts` | Fix `await isToolReadOnly` in `djs`; cut 51 tools to ~28 (delete `channel_read`, collapse `task_*`, `send_email`+`reply_email`, `pipeline_*`, `memory_manage`, scope `was_reported`/`mark_reported`); reorder prompt sections static-first for cache hits; wire `pi-durable` native compaction + `beforeCompact` memory flush; live ephemeral WS subagent status + `cancel_subagent` + optional `background` model; thread naming prefers `backgroundModel`. |
| **W7: `pi-ai` Memory Intelligence, Smart Reminders & Zero-Noise Brief** | `t3/w7-piai-memory-brief` | `apps/server/src/memory/memory.ts`, `apps/server/src/scheduling/routines.ts`, `apps/server/src/types.ts`, `apps/server/test/wave2-memory-proactivity.test.ts` | Delete `WorkersAiBinding`, `createWorkersAiEmbedder`, and `env.AI`; add `keywords` column + FTS5 indexing generated via `pi-ai` in `consolidateWithModel`; pass top-15 active facts with IDs into consolidation for real `supersedesId` contradiction handling; add optional `createProviderEmbedder` using existing `pi-ai` Vault credentials (`openai`/`EMBEDDING_URL`); async `renderQueryRecallHybrid`; `runAt` local-time reminders with list/cancel; zero-noise `assembleMorningBriefSnapshot` that skips LLM when empty. |
| **W8: Single-DO `OAuthStore`, Durable `tock_webhooks` Registry & MCP Polish** | `t3/w8-single-do-webhooks` | `apps/server/src/db/schema.ts`, `apps/server/src/mcp/oauth-store.ts`, `apps/server/src/mcp/server.ts`, `apps/server/src/mcp/mcp.ts`, `apps/server/src/webhooks/store.ts`, `apps/server/src/index.ts`, `apps/server/wrangler.jsonc`, `apps/server/test/wave2-single-do-webhooks.test.ts` | Fold `OAuthStore` DO into `McpOAuthStore(sql)` inside `TockDO` and remove `OAUTH_STORE` binding from `wrangler.jsonc`; add `tock_webhooks` table + `WebhookStore` CRUD (`upsertHook`/`getHook`/`listHooks`/`deleteHook`) + automatic secret/filter/channel resolution in `/api/hooks/:id`; delete `tock_mcp_event_watches` polling plumbing; add structured `auth_expired`/`rate_limited` MCP error recovery hints; trim unused duplicate REST routes. |

## Shared rules for W6, W7, and W8

1. Use `poteto-mode` principles (`subtract-before-you-add`, `outcome-oriented-execution`, `prove-it-works`), `typescript-best-practices`, and run `/no-comments` via `delegate_task` (`providerInstanceId: "pi"`, `model: "opencode-go/deepseek-v4.1-flash"`, `options: { thinking: "high" }`) before finishing.
2. Zero Workers AI, zero voice/audio code, zero web search/fetch tools, zero server-specific MCP branches (`t3code` or Composio).
3. Keep `propose_plan`, `draft_message`, and `routine_upsert` tool names intact for existing client card rendering.
4. No silent fallbacks or backward-compatibility shims. Fail loudly with typed errors.
5. Run `export PATH="$HOME/.bun/bin:$PATH" && bun run check` and ensure every test and lint gate exits 0 before committing on the worktree branch.
