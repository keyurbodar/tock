# Tock architecture plan

## Goal

Build Tock into a low-cost, durable, edge-native personal agent on Cloudflare Workers and Durable Objects that matches or beats Claude Duet and Hark on core agent capability while staying well inside the Cloudflare Workers Free Tier.

## Core architectural stance

1. Tock is the brain and durable state engine on Cloudflare Workers and Durable Objects.
2. External capabilities connect through standard generic MCP and standard push webhooks. Never add server-specific branches or special cases for `t3code`, Composio, or any other MCP server.
3. SaaS app integrations (Gmail, Calendar, Slack, Linear, GitHub, Stripe, and others) connect through Composio Tool Router over standard MCP and Composio Triggers over standard webhooks.
4. Heavy execution (coding, worktrees, multi-machine ops, interactive browser, simulators) connects through any execution MCP server (such as `t3code` MCP) using the same generic MCP interface.
5. Every state mutation is durable in SQLite. No silent fallbacks, no backward-compatibility shims, and no legacy migrations.
6. Explicit scope boundaries for this build:
   - Keep `OpenUI`, `Surface`, and `html_render` untouched until a later decision.
   - Pause native web search and web fetch tools for a dedicated later design.
   - Defer security hardening, external action-intent and DLP classifiers, non-blocking approval queues, and credential hardening until all core engine work is complete.

## System architecture

```mermaid
flowchart TB
    subgraph CLIENT["Client (Web / PWA)"]
        WS_C[WebSocket client]
        PUSH_C[Service worker Web Push]
    end

    subgraph EDGE["Cloudflare Worker (Stateless Edge)"]
        ROUTER[HTTP + WS router]
        HOOK_V[Webhook HMAC verifier<br/>fast 202 ack before DO wake]
        IN_MCP[Inbound OAuth MCP /mcp]
    end

    subgraph DO["TockDO (1 Durable Object per owner, hibernatable)"]
        HWS[Hibernated WebSocket handler<br/>auto ping/pong, 0 GB-s idle]
        CORE[Agent runtime + PiHarness]
        STORE[(ConversationSqliteStorage<br/>4 WITHOUT ROWID tables<br/>ephemeral RAM pi.live)]
        MEM[(Hybrid Memory +<br/>tock_transcript_fts)]
        MCP_H[Generic McpHub +<br/>tock_mcp_tools_fts]
        DJS[djs WASM sandbox<br/>zero-token watchers & filters]
        SCHED[Cloudflare Scheduler<br/>DST-safe alarms & hidden triage]
        PUSH_S[Web Push VAPID notifier]
    end

    subgraph EXT["Generic External Hands"]
        COMP[Composio Tool Router MCP<br/>1,000+ managed SaaS apps]
        EXEC[Any Execution MCP<br/>e.g. t3code: coding, browser, devices]
        TRIG[Push Webhooks<br/>Composio Triggers, GitHub, Stripe]
    end

    WS_C <-->|Hibernated WS 20:1| HWS
    PUSH_S --> PUSH_C
    ROUTER --> HWS
    TRIG --> HOOK_V -->|verified & deduped| DO
    IN_MCP --> DO
    CORE <--> STORE
    CORE <--> MEM
    CORE --> MCP_H
    CORE --> DJS
    SCHED --> DJS
    SCHED --> CORE
    MCP_H --> COMP
    MCP_H --> EXEC
```

## Core engine audit rubric (security deferred)

Scores measure only what Tock itself owns and enforces. Connected MCP servers do not add borrowed credit.

| Pillar | Weight | Tock baseline | Claude Duet ref | Hark ref | Tock target |
|---|---:|---:|---:|---:|---:|
| Generic MCP and tool execution | 22% | 5.5 | 7.5 | 8.5 | 9.0 |
| Memory, context, and cross-chat search | 22% | 5.0 | 7.8 | 8.2 | 8.8 |
| Durable core, state, and scalability | 20% | 6.0 | 8.5 | 7.5 | 9.0 |
| Proactivity, scheduling, and noise control | 14% | 6.0 | 7.2 | 7.5 | 9.0 |
| Task lifecycle, channels, and outputs | 12% | 7.0 | 8.0 | 8.5 | 9.0 |
| Token, latency, and Cloudflare cost efficiency | 10% | 5.0 | 6.5 | 7.8 | 9.2 |
| **Weighted total** | **100%** | **5.7 / 10** | **7.7 / 10** | **8.0 / 10** | **9.0 / 10** |

## Documents in this folder

- `plan/cloudflare-engineering.md`: Cloudflare Workers and Durable Objects cost model, verified leaks, WebSocket Hibernation, `ConversationSqliteStorage`, and automated budget gates.
- `plan/duet-hark-engineering.md`: Generic MCP discovery and async watching, edge-verified push webhooks, hybrid memory, transcript FTS5, quiet proactivity, MIME email parsing, live surfaces, shareable pages, and deferred hardening ledger.
- `plan/parallel-workstreams.md`: File-ownership map and parallel execution plan across isolated git worktrees.
