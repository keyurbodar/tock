# Wave 3 architecture: OSS package consolidation, document ingestion, calendar recurrence & tool spillover

## Goal

Replace hand-rolled infrastructure with battle-tested Cloudflare Workers-native open-source packages, unlock native document ingestion and FTS5 file search, add RFC 5545 calendar recurrence, eliminate silent truncation of large MCP/HTTP tool outputs, and enable portable DO backup/restore — all while staying inside Cloudflare Workers Free Tier budgets and zero Workers AI.

## Architecture diagram

```mermaid
flowchart TB
    subgraph INGEST["Inbound & Edge (Zero Hand-Rolled Parsers)"]
        EMAIL[Inbound Email<br/>postal-mime + isAutoReplyEmail]
        UPLOAD[File Uploads<br/>PDF / DOCX / XLSX / CSV / ICS]
        LINK[Link Previews<br/>Workers HTMLRewriter 0 KB]
        EXPORT[GET /api/export & POST /api/import<br/>fflate portable ZIP]
    end

    subgraph DO["Single TockDO (SQLite + Hibernation)"]
        DOCS[Document Extractor<br/>unpdf / fflate OOXML / papaparse / ical.js]
        FFTS[(tock_files_fts<br/>SQLite FTS5)]
        SCHED[Calendar Scheduler<br/>croner IANA TZ + rrule RFC 5545]
        SKILL[SkillStore<br/>yaml frontmatter parser]
        SPILL[Tool-Result Spillover<br/>>8 KB -> /workspace/.scratch/ + schema preview]
        DJS[djs Codemode<br/>0-token filter/aggregate over spilled JSON]
        WS[Workspace<br/>fuzzy edit + grep/find + scratch TTL]
        HOOKS[webhook tool<br/>upsert / list / delete / errors]
    end

    EMAIL -->|attachments| DOCS
    UPLOAD --> DOCS
    DOCS --> FFTS
    SPILL --> WS --> DJS
    EXPORT <--> DO
```

## Large tool-result spillover flow

```mermaid
sequenceDiagram
    participant LLM as Agent Loop
    participant T as mcp_call / http_request
    participant S as spillover.ts
    participant W as /workspace/.scratch
    participant D as djs (codemode)

    LLM->>T: Call MCP tool (returns 80 KB / 200 items)
    T->>S: Output > 8 KB threshold
    S->>W: Write full payload to /workspace/.scratch/<id>.json
    S-->>LLM: Return { spilled: true, path, bytes, shape, totalItems: 200, preview: first 10 }
    LLM->>D: Run 3-line JS filter/aggregation on /workspace/.scratch/<id>.json
    D-->>LLM: Exact filtered answer across all 200 items (0 lost rows, minimal prompt tokens)
```

## Parallel workstreams (Wave 3)

| Thread | Branch | Primary Files Owned | OSS Packages | Key Deliverables |
|---|---|---|---|---|
| **W9: OSS Plumbing & Calendar Scheduling** | `t3/w9-oss-plumbing-rrule` | `apps/server/src/channels/email.ts`, `apps/server/src/memory/skills.ts`, `apps/server/src/channels/links.ts`, `apps/server/src/scheduling/routines.ts`, `packages/protocol/src/requests.ts`, `apps/server/src/types.ts`, `apps/server/test/wave3-oss-plumbing.test.ts` | `postal-mime`, `mimetext`, `yaml` (already in workspace via `agents`), `croner`, `rrule`, Workers `HTMLRewriter` | Replace hand-rolled MIME parse/build with `postal-mime` + `mimetext` + `agents/email` `isAutoReplyEmail` loop guard; replace regex frontmatter with `yaml`; replace regex link HTML parsing with native `HTMLRewriter`; replace manual DST math with `croner` and add RFC 5545 `"rrule"` `scheduleType` via `rrule`. |
| **W10: Document Ingestion, File FTS5 & Portable Backup** | `t3/w10-docs-fts-export` | `apps/server/src/persistence/documents.ts`, `apps/server/src/persistence/files.ts`, `apps/server/src/persistence/export.ts`, `apps/server/src/db/schema.ts`, `apps/server/src/index.ts`, `apps/server/src/do.ts` (export/import + file search), `apps/server/test/wave3-documents-export.test.ts` | `unpdf`, `fflate`, `papaparse`, `@types/papaparse`, `ical.js` | Extract text/tables/events from PDF (`unpdf` lazy import), DOCX/XLSX (`fflate`), CSV/TSV (`papaparse`), and ICS (`ical.js`); index into `tock_files_fts` on `FileStore.put` (including email attachments); return extracted text from `FileStore.readExtracted` and search via `FileStore.search`; add `GET /api/export` & `POST /api/import` portable ZIP backup (excluding raw secrets). |
| **W11: Tool Spillover, Self-Serve `webhook`/Reminder Tools & Workspace Upgrade** | `t3/w11-spillover-workspace` | `apps/server/src/runtime/spillover.ts`, `apps/server/src/runtime/tools.ts`, `apps/server/src/persistence/workspace.ts`, `apps/server/src/do.ts` (webhook/followup tool wiring), `packages/protocol/src/work-log/sentences.ts`, `apps/server/test/wave3-spillover-workspace.test.ts` | Evaluate `@cloudflare/computer` vs `diff` (keep Cloudflare SQLite write budget green!) | Spill >8 KB `mcp_call`/`http_request` payloads to `/workspace/.scratch/<id>.json` with schema preview + periodic 24h TTL cleanup; expose `webhook` tool (`list`/`upsert`/`delete`/`errors`) and upgrade `schedule_followup` (`runAt` + `list`/`cancel`) staying <=32 tools; upgrade workspace with whitespace-tolerant editing + `grep`/`find` + revision history/rollback. |

## Shared rules for W9, W10, and W11

1. Use `poteto-mode` (`subtract-before-you-add`, `outcome-oriented-execution`, `prove-it-works`), `typescript-best-practices`, and run `/no-comments` via `delegate_task` (`providerInstanceId: "pi"`, `model: "opencode-go/deepseek-v4.1-flash"`, `options: { thinking: "high" }`).
2. Add ONLY the packages your workstream actually imports to `apps/server/package.json` so `knip` passes cleanly on your worktree.
3. Zero Workers AI, zero voice/audio, zero web search/fetch tools, zero server-specific MCP branches, zero silent fallbacks.
4. Keep `propose_plan`, `draft_message`, and `routine_upsert` tool names intact.
5. Verify `export PATH="$HOME/.bun/bin:$PATH" && bun run check` exits 0 (including all Cloudflare SQLite write/read budget tests and Knip) before committing on your worktree branch.
