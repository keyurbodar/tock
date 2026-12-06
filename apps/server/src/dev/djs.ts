import { auditHtmlRender } from "@tock/protocol/html-render";
import { sha256Hex } from "../lib/crypto.js";
import type { DeliverableRecord, DeliverableStore } from "../duet/deliverables.js";
import type { UnifiedMemory } from "../memory/memory.js";
import type { ReportLedger } from "../memory/reports.js";
import { searchStoredFiles, toStoredFileSummary } from "../persistence/document-writer.js";
import type { FileStore } from "../persistence/files.js";
import type { WorkspaceStore } from "../persistence/workspace.js";
import type { ExecutionGuards } from "../runtime/guards.js";
import {
  createArtifacts,
  isMemoryItemKind,
  resolveHtmlSource,
  saveRedactedMemory,
  shareFile,
  vaultFetch,
} from "../runtime/host-actions.js";
import type { Vault } from "../secrets/vault.js";
import type { NotificationUrgency, NotifyResult } from "../types.js";
import type { Sandbox } from "./djs-wasm.js";

export const TOCK_CODEMODE_DTS = `declare namespace tock {
  function fetch(url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }): Promise<{ status: number; ok: boolean; body: string }>;
  function callMcp(server: string, tool: string, args?: Record<string, unknown>): Promise<unknown>;
  function memorySearch(query: string, limit?: number): Promise<Array<{ id: string; kind: string; content: string }>>;
  function memorySave(kind: "fact" | "decision" | "summary" | "preference", content: string): Promise<{ addedIds: string[] }>;
  function readFile(id: string): Promise<{ name: string; mime: string; text: string } | null>;
  function writeFile(name: string, content: string, mime?: string): Promise<{ id: string; name: string; size: number }>;
  function listFiles(): Promise<Array<{ id: string; name: string; mime: string; size: number; url: string; ref: string }>>;
  function searchFiles(query: string, limit?: number): Promise<Array<{ id: string; name: string; mime: string; size: number; createdAt: number; url: string; ref: string; snippet?: string }>>;
  function createFile(spec: { name: string; format?: "json" | "md" | "text" | "html" | "xml" | "svg" | "ics" | "csv" | "tsv" | "zip" | "xlsx" | "pdf" | "docx" | "binary"; mime?: string; content?: string; markdown?: string; title?: string; data?: unknown; rows?: unknown[]; sheets?: Array<{ name: string; headers?: string[]; rows: Array<Array<string | number | boolean | null>> }>; tables?: Array<{ headers?: string[]; rows: Array<Array<string | number | boolean | null>> }>; entries?: Array<{ name?: string; fileId?: string; workspacePath?: string; content?: string; base64?: string }>; base64?: string }): Promise<{ id: string; name: string; mime: string; size: number; url: string; ref: string }>;
  function createFiles(specs: Array<{ name: string; format?: "json" | "md" | "text" | "html" | "xml" | "svg" | "ics" | "csv" | "tsv" | "zip" | "xlsx" | "pdf" | "docx" | "binary"; mime?: string; content?: string; markdown?: string; title?: string; data?: unknown; rows?: unknown[]; sheets?: Array<{ name: string; headers?: string[]; rows: Array<Array<string | number | boolean | null>> }>; tables?: Array<{ headers?: string[]; rows: Array<Array<string | number | boolean | null>> }>; entries?: Array<{ name?: string; fileId?: string; workspacePath?: string; content?: string; base64?: string }>; base64?: string }>): Promise<Array<{ id: string; name: string; mime: string; size: number; url: string; ref: string }>>;
  function shareFile(idOrWorkspacePath: string): Promise<{ id: string; name: string; mime: string; size: number; url: string; ref: string }>;
  function fsRead(path: string): Promise<string | null>;
  function fsWrite(path: string, content: string): Promise<{ path: string; size: number; updatedAt: number }>;
  function fsEdit(path: string, oldString: string, newString: string, replaceAll?: boolean): Promise<{ path: string; size: number; updatedAt: number }>;
  function fsDelete(path: string): Promise<boolean>;
  function fsList(prefix?: string): Promise<Array<{ path: string; size: number; updatedAt: number }>>;
  function fsGlob(pattern: string): Promise<Array<{ path: string; size: number; updatedAt: number }>>;
  function htmlPreview(htmlOrPath: { html?: string; path?: string }): Promise<{ ok: boolean; problems: string[]; warnings: string[]; stats: { bytes: number; scripts: number; svgs: number; canvases: number; externalLinks: number; fileRefs: string[] } }>;
  function wasReported(key: string): Promise<{ reported: boolean; item: { key: string; summary: string | null; reportedAt: number } | null }>;
  function markReported(key: string, summary?: string, ttlSeconds?: number): Promise<{ key: string; summary: string | null; reportedAt: number }>;
  function publishDeliverable(input: { id?: string; kind: "workspace" | "file" | "surface"; refId: string; title: string; summary?: string; sources?: string[]; taskId?: string }): Promise<{ id: string; title: string; kind: string; refId: string }>;
  function listDeliverables(filter?: { channelId?: string; taskId?: string }): Promise<Array<{ id: string; title: string; kind: string; refId: string; summary: string | null }>>;
  function scheduleFollowup(delaySeconds: number, note: string): Promise<{ scheduleId: string }>;
  function notify(title: string, body: string, urgency?: "low" | "normal" | "urgent"): Promise<{ delivered: boolean; queued: boolean; urgency: string }>;
}`;

export interface DjsHostBridge {
  vault: Vault;
  memory: UnifiedMemory;
  guards: ExecutionGuards;
  files: FileStore;
  workspace?: WorkspaceStore;
  reports?: ReportLedger;
  deliverables?: DeliverableStore;
  onDeliverablePublished?: (deliverable: DeliverableRecord) => void;
  notifyOwner: (title: string, body: string, urgency?: NotificationUrgency) => Promise<NotifyResult>;
  scheduleFollowup: (delaySeconds: number, note: string) => Promise<string>;
  callMcpTool?: (server: string, tool: string, args: Record<string, unknown>) => Promise<unknown>;
  isMcpToolReadOnly?: (server: string, tool: string) => Promise<boolean>;
  isMemoryPaused?: () => boolean;
}

export interface DjsRunResult {
  ok: boolean;
  valueJson?: string;
  logs: string[];
  error?: string;
}

const DEFAULT_MEMORY_LIMIT = 32 << 20;
const DEFAULT_MAX_FUEL = 2_000_000;
const SYNTAX_MEMORY_LIMIT = 8 << 20;
const SYNTAX_FUEL_PER_SCRIPT = 400_000;
const utf8Encoder = new TextEncoder();

const EMPTY_HTML_STATS: ReturnType<typeof auditHtmlRender>["stats"] = {
  bytes: 0,
  scripts: 0,
  svgs: 0,
  canvases: 0,
  externalLinks: 0,
  fileRefs: [],
};

async function checkScriptInSandbox(
  sb: Sandbox,
  jsSource: string,
  isModule: boolean,
): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: string }> {
  const normalized = isModule
    ? jsSource
        .replace(/^\s*import\s+(?:[\s\S]*?\s+from\s+)?["'][^"']+["']\s*;?/gm, (m) =>
          m.replace(/[^\n]/g, " "),
        )
        .replace(/^\s*export\s+(?:default\s+)?/gm, "")
        .replace(/\bimport\.meta\b/g, "({url:location.href})")
    : jsSource;
  try {
    const wrapper = isModule ? "async function" : "function";
    await sb.runAsync(`${wrapper} __tock_syntax_check__() {\n${normalized}\n}\nreturn true;`, {});
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export class DjsRuntime {
  private readonly bridge: DjsHostBridge;
  private readonly scriptAuditCache = new Map<string, readonly string[]>();

  constructor(_sql: SqlStorage | undefined, bridge: DjsHostBridge) {
    this.bridge = bridge;
  }

  /**
   * Parse an inline HTML <script> block inside the djs WASM engine without executing DOM code,
   * catching syntax errors, unbalanced braces, and malformed literals inside the Cloudflare Worker at zero cost.
   */
  async checkScriptSyntax(
    jsSource: string,
    isModule = false,
  ): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: string }> {
    const { createDjsSandbox } = await import("./djs-wasm.js");
    const sb = await createDjsSandbox({
      memoryLimit: SYNTAX_MEMORY_LIMIT,
      maxFuel: SYNTAX_FUEL_PER_SCRIPT,
      jsonBoundary: true,
      typescript: false,
    });
    try {
      return await checkScriptInSandbox(sb, jsSource, isModule);
    } finally {
      sb.dispose();
    }
  }

  async previewHtml(source: string): Promise<{
    readonly ok: boolean;
    readonly problems: readonly string[];
    readonly warnings: readonly string[];
    readonly stats: ReturnType<typeof auditHtmlRender>["stats"];
  }> {
    const audit = auditHtmlRender(source);
    const problems = [...audit.problems];
    const warnings = [...audit.warnings];

    if (audit.inlineScripts.length > 0) {
      const cacheKey = await sha256Hex(
        audit.inlineScripts.map((s) => `${s.index}:${s.line}:${s.isModule ? 1 : 0}:${s.code}`).join("\0"),
      );
      const cached = this.scriptAuditCache.get(cacheKey);
      if (cached) {
        problems.push(...cached);
      } else {
        const scriptProblems: string[] = [];
        const { createDjsSandbox } = await import("./djs-wasm.js");
        const sb = await createDjsSandbox({
          memoryLimit: SYNTAX_MEMORY_LIMIT,
          maxFuel: SYNTAX_FUEL_PER_SCRIPT,
          jsonBoundary: true,
          typescript: false,
        });
        try {
          for (const script of audit.inlineScripts) {
            const check = await checkScriptInSandbox(sb, script.code, script.isModule);
            if (!check.ok) {
              scriptProblems.push(
                `Script #${script.index} (line ${script.line}) syntax error: ${check.error}`,
              );
            }
          }
        } finally {
          sb.dispose();
        }
        if (this.scriptAuditCache.size >= 16) {
          const oldest = this.scriptAuditCache.keys().next().value;
          if (oldest !== undefined) this.scriptAuditCache.delete(oldest);
        }
        this.scriptAuditCache.set(cacheKey, scriptProblems);
        problems.push(...scriptProblems);
      }
    }

    for (const fileId of audit.stats.fileRefs) {
      if (!this.bridge.files.getMeta(fileId)) {
        problems.push(`Referenced attachment /api/files/${fileId} does not exist.`);
      }
    }

    return {
      ok: problems.length === 0,
      problems,
      warnings,
      stats: audit.stats,
    };
  }

  async runWebhookFilter(
    scriptNameOrPath: string,
    input: { headers: Record<string, string>; payload: unknown },
  ): Promise<
    | { readonly ok: true; readonly pass: boolean; readonly summary?: string; readonly channelId?: string }
    | { readonly ok: false; readonly error: string }
  > {
    const tsSource = this.bridge.workspace?.readScript(scriptNameOrPath);
    if (!tsSource) {
      return { ok: false, error: `webhook_filter_not_found:${scriptNameOrPath}` };
    }
    const res = await this.runCode(
      tsSource,
      { headers: input.headers, payload: input.payload },
      { readOnly: true },
    );
    if (!res.ok) {
      return { ok: false, error: res.error ?? "webhook_filter_execution_failed" };
    }
    if (res.valueJson === undefined) {
      return { ok: false, error: "webhook_filter_empty_return" };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(res.valueJson);
    } catch {
      return { ok: false, error: "webhook_filter_invalid_json" };
    }
    if (typeof parsed === "boolean") {
      return { ok: true, pass: parsed };
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, error: "webhook_filter_invalid_return" };
    }
    const obj = parsed as { pass?: unknown; summary?: unknown; channelId?: unknown };
    if (typeof obj.pass !== "boolean") {
      return { ok: false, error: "webhook_filter_missing_pass_boolean" };
    }
    const summary = typeof obj.summary === "string" ? obj.summary : undefined;
    const channelId =
      typeof obj.channelId === "string" && obj.channelId.trim().length > 0
        ? obj.channelId.trim()
        : undefined;
    return {
      ok: true,
      pass: obj.pass,
      ...(summary !== undefined ? { summary } : {}),
      ...(channelId !== undefined ? { channelId } : {}),
    };
  }

  async runCode(
    tsSource: string,
    params: Record<string, unknown> = {},
    opts?: {
      maxFuel?: number;
      memoryLimit?: number;
      readOnly?: boolean;
      allowedMcp?: readonly string[] | null;
      channelId?: string | null;
    },
  ): Promise<DjsRunResult> {
    const logs: string[] = [];
    const pushLog = (...args: unknown[]) => {
      if (logs.length >= 100) return;
      logs.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
    };

    const { createDjsSandbox } = await import("./djs-wasm.js");
    const sb = await createDjsSandbox({
      memoryLimit: opts?.memoryLimit ?? DEFAULT_MEMORY_LIMIT,
      maxFuel: opts?.maxFuel ?? DEFAULT_MAX_FUEL,
      jsonBoundary: true,
      typescript: true,
      console: {
        log: pushLog,
        info: pushLog,
        warn: pushLog,
        error: pushLog,
        debug: pushLog,
      },
      asyncFunctions: {
        "tock.fetch": (url: unknown, init?: unknown) => {
          const reqInit = (init && typeof init === "object" ? init : {}) as {
            method?: string;
            headers?: Record<string, string>;
            body?: string;
          };
          return vaultFetch(this.bridge, {
            url: String(url),
            method: reqInit.method,
            headers: reqInit.headers,
            body: typeof reqInit.body === "string" ? reqInit.body : undefined,
            readOnly: opts?.readOnly,
          });
        },
        "tock.memorySearch": (query: unknown, limit?: unknown) => {
          return this.bridge.memory.searchHybrid(
            String(query),
            typeof limit === "number" ? limit : 6,
          );
        },
        "tock.memorySave": (kind: unknown, content: unknown) => {
          const rawKind = String(kind);
          if (!isMemoryItemKind(rawKind)) {
            throw new Error(`invalid_memory_kind:${rawKind}`);
          }
          return saveRedactedMemory(this.bridge, {
            kind: rawKind,
            content: String(content),
            channelId: opts?.channelId ?? null,
            readOnly: opts?.readOnly,
          });
        },
        "tock.readFile": async (id: unknown) => {
          const found = await this.bridge.files.readText(String(id));
          if (!found) return null;
          return { name: found.meta.name, mime: found.meta.mime, text: found.text };
        },
        "tock.writeFile": async (name: unknown, content: unknown, mime?: unknown) => {
          if (opts?.readOnly) throw new Error("background_read_only: writeFile blocked");
          const bytes = utf8Encoder.encode(String(content));
          const meta = await this.bridge.files.put(
            String(name),
            String(mime ?? "text/plain"),
            bytes,
          );
          return { id: meta.id, name: meta.name, size: meta.size };
        },
        "tock.listFiles": () => {
          return this.bridge.files.list().map((f) => toStoredFileSummary(f));
        },
        "tock.searchFiles": (query: unknown, limit?: unknown) => {
          return searchStoredFiles(
            this.bridge.files,
            String(query),
            typeof limit === "number" ? limit : 20,
          );
        },
        "tock.createFile": async (spec: unknown) => {
          const [created] = await createArtifacts(this.bridge, [spec], {
            readOnly: opts?.readOnly,
          });
          return created!;
        },
        "tock.createFiles": async (specs: unknown) => {
          if (opts?.readOnly) throw new Error("background_read_only: createFiles blocked");
          if (!Array.isArray(specs)) throw new Error("files_array_required");
          return createArtifacts(this.bridge, specs, { readOnly: opts?.readOnly });
        },
        "tock.shareFile": async (idOrWorkspacePath: unknown) => {
          const shared = await shareFile(this.bridge, {
            kind: "auto",
            target: String(idOrWorkspacePath),
            readOnly: opts?.readOnly,
          });
          if (!shared.ok) throw new Error(shared.message);
          return shared.file;
        },
        "tock.fsRead": (path: unknown) => {
          if (!this.bridge.workspace) throw new Error("workspace_not_available");
          return this.bridge.workspace.read(String(path));
        },
        "tock.fsWrite": (path: unknown, content: unknown) => {
          if (!this.bridge.workspace) throw new Error("workspace_not_available");
          if (opts?.readOnly) throw new Error("background_read_only: fsWrite blocked");
          return this.bridge.workspace.write(String(path), String(content));
        },
        "tock.fsEdit": (path: unknown, oldStr: unknown, newStr: unknown, replaceAll?: unknown) => {
          if (!this.bridge.workspace) throw new Error("workspace_not_available");
          if (opts?.readOnly) throw new Error("background_read_only: fsEdit blocked");
          return this.bridge.workspace.edit(
            String(path),
            String(oldStr),
            String(newStr),
            Boolean(replaceAll),
          );
        },
        "tock.fsDelete": (path: unknown) => {
          if (!this.bridge.workspace) throw new Error("workspace_not_available");
          if (opts?.readOnly) throw new Error("background_read_only: fsDelete blocked");
          return this.bridge.workspace.delete(String(path));
        },
        "tock.fsList": (prefix?: unknown) => {
          if (!this.bridge.workspace) throw new Error("workspace_not_available");
          return this.bridge.workspace.list(prefix ? String(prefix) : undefined);
        },
        "tock.fsGlob": (pattern: unknown) => {
          if (!this.bridge.workspace) throw new Error("workspace_not_available");
          return this.bridge.workspace.glob(String(pattern));
        },
        "tock.htmlPreview": async (input: unknown) => {
          const obj =
            input && typeof input === "object"
              ? (input as { html?: unknown; path?: unknown })
              : {};
          const source = resolveHtmlSource(this.bridge.workspace, obj);
          if (!source.ok) {
            return {
              ok: false,
              problems: [source.error],
              warnings: [],
              stats: EMPTY_HTML_STATS,
            };
          }
          return this.previewHtml(source.html);
        },
        "tock.notify": async (title: unknown, body: unknown, urgency?: unknown) => {
          const u = urgency === "low" || urgency === "urgent" ? urgency : "normal";
          return this.bridge.notifyOwner(String(title), String(body), u);
        },
        "tock.wasReported": (key: unknown) => {
          if (!this.bridge.reports) throw new Error("reports_not_available");
          const item = this.bridge.reports.wasReported(String(key));
          return { reported: Boolean(item), item };
        },
        "tock.markReported": (key: unknown, summary?: unknown, ttlSeconds?: unknown) => {
          if (!this.bridge.reports) throw new Error("reports_not_available");
          return this.bridge.reports.markReported({
            key: String(key),
            summary: typeof summary === "string" ? summary : undefined,
            channelId: opts?.channelId ?? null,
            ttlSeconds: typeof ttlSeconds === "number" ? ttlSeconds : undefined,
          });
        },
        "tock.publishDeliverable": (input: unknown) => {
          if (!this.bridge.deliverables) throw new Error("deliverables_not_available");
          if (!input || typeof input !== "object") throw new Error("deliverable_input_required");
          const raw = input as Record<string, unknown>;
          const kind =
            raw.kind === "workspace" || raw.kind === "file" || raw.kind === "surface"
              ? raw.kind
              : null;
          if (!kind) throw new Error("deliverable_invalid_kind");
          const deliverable = this.bridge.deliverables.publish({
            id: typeof raw.id === "string" ? raw.id : undefined,
            taskId: typeof raw.taskId === "string" ? raw.taskId : null,
            channelId:
              typeof raw.channelId === "string" ? raw.channelId : (opts?.channelId ?? null),
            kind,
            refId: String(raw.refId ?? ""),
            title: String(raw.title ?? ""),
            summary: typeof raw.summary === "string" ? raw.summary : undefined,
            sources: Array.isArray(raw.sources) ? raw.sources.map(String) : undefined,
          });
          this.bridge.onDeliverablePublished?.(deliverable);
          return deliverable;
        },
        "tock.listDeliverables": (filter?: unknown) => {
          if (!this.bridge.deliverables) throw new Error("deliverables_not_available");
          const raw = filter && typeof filter === "object" ? (filter as Record<string, unknown>) : {};
          return this.bridge.deliverables.list({
            channelId: typeof raw.channelId === "string" ? raw.channelId : undefined,
            taskId: typeof raw.taskId === "string" ? raw.taskId : undefined,
          });
        },
        "tock.scheduleFollowup": async (delaySeconds: unknown, note: unknown) => {
          const id = await this.bridge.scheduleFollowup(Number(delaySeconds), String(note));
          return { scheduleId: id };
        },
        "tock.callMcp": async (server: unknown, tool: unknown, args?: unknown) => {
          if (!this.bridge.callMcpTool) {
            throw new Error("mcp_not_available");
          }
          const serverName = String(server);
          if (opts?.allowedMcp && !opts.allowedMcp.includes(serverName)) {
            throw new Error(`channel_mcp_not_allowed:${serverName}`);
          }
          if (
            opts?.readOnly &&
            !(await this.bridge.isMcpToolReadOnly?.(serverName, String(tool)))
          ) {
            throw new Error(
              `background_read_only: MCP tool "${String(tool)}" lacks readOnlyHint=true and is blocked during background turns`,
            );
          }
          return this.bridge.callMcpTool(
            serverName,
            String(tool),
            (args && typeof args === "object" ? args : {}) as Record<string, unknown>,
          );
        },
      },
    });

    try {
      const value = await sb.runAsync(tsSource, params);
      const safeLogs = await Promise.all(logs.map((l) => this.bridge.vault.redact(l)));
      return {
        ok: true,
        valueJson: value === undefined ? undefined : JSON.stringify(value),
        logs: safeLogs,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const safeError = await this.bridge.vault.redact(msg);
      const safeLogs = await Promise.all(logs.map((l) => this.bridge.vault.redact(l)));
      return { ok: false, error: safeError, logs: safeLogs };
    } finally {
      sb.dispose();
    }
  }
}
