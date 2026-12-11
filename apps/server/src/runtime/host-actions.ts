import type { DomainRuntime } from "../platform/DomainRuntime.js";
import type { MemoryTopic } from "@kiko/protocol";
import { SubrequestBudgetError } from "./Guards.js";
import type { Memory } from "../memory/Memory.js";
import { inferMimeFromName } from "../files/mime.js";
import { toStoredFileSummary, type StoredFileSummary } from "../files/file-model.js";
import type { Files } from "../files/Files.js";
import type { Workspace } from "../files/Workspace.js";
import { normalizeWorkspacePath, resolveWorkspacePath } from "../files/workspace-tree.js";
import {
  createArtifactResolvers,
  createStoredArtifacts,
  parseArtifactInput,
} from "../files/writers/index.js";
import type { Vault } from "../storage/Vault.js";
import type { MemoryItem } from "../types.js";
import type { Guards } from "./Guards.js";
import { publicUrl } from "../lib/http.js";

const utf8Encoder = new TextEncoder();

export type MemoryItemKind = MemoryItem["kind"];

const MEMORY_ITEM_KINDS: ReadonlySet<string> = new Set([
  "fact",
  "decision",
  "summary",
  "preference",
]);

export function isMemoryItemKind(value: unknown): value is MemoryItemKind {
  return typeof value === "string" && MEMORY_ITEM_KINDS.has(value);
}

export interface VaultFetchInput {
  readonly url: string;
  readonly method?: string;
  readonly headers?: Record<string, string>;
  readonly query?: Record<string, string>;
  readonly body?: string;
  readonly readOnly?: boolean;
}

export interface VaultFetchResult {
  readonly status: number;
  readonly ok: boolean;
  readonly location?: string;
  readonly body: string;
}

export async function vaultFetch(
  deps: { readonly domain: DomainRuntime; readonly vault: Vault["Service"]; readonly guards: Guards["Service"] },
  input: VaultFetchInput,
): Promise<VaultFetchResult> {
  const method = (input.method ?? "GET").toUpperCase();
  if (input.readOnly && method !== "GET") {
    throw new Error(`background_read_only: fetch ${method} is blocked during background turns`);
  }
  const check = deps.domain.runSync(deps.guards.recordSubrequest(1));
  if (!check.allowed) {
    throw new SubrequestBudgetError({ limit: check.limit });
  }
  const baseUrl = await deps.domain.runPromise(deps.vault.injectForUrl(input.url, input.url));
  let finalUrl = baseUrl;
  if (input.query && Object.keys(input.query).length > 0) {
    const parsedUrl = new URL(baseUrl);
    for (const [k, v] of Object.entries(input.query)) {
      parsedUrl.searchParams.set(k, await deps.domain.runPromise(deps.vault.injectForUrl(parsedUrl.toString(), v)));
    }
    finalUrl = parsedUrl.toString();
  }
  const headers = input.headers
    ? await deps.domain.runPromise(deps.vault.injectRecordForUrl(finalUrl, input.headers))
    : undefined;
  const body =
    input.body !== undefined ? await deps.domain.runPromise(deps.vault.injectForUrl(finalUrl, input.body)) : undefined;
  // SSRF guard: only fetch public URLs (after secret injection resolves the real URL).
  if (!publicUrl(finalUrl)) {
    throw new Error("vault_fetch_blocked_by_ssrf_guard_disallowed_url");
  }
  const res = await fetch(finalUrl, {
    method,
    headers,
    body,
    redirect: "manual",
  });
  const safeText = await deps.domain.runPromise(deps.vault.redact(await res.text()));
  const rawLocation = res.headers.get("location");
  const location = rawLocation ? await deps.domain.runPromise(deps.vault.redact(rawLocation)) : undefined;
  return {
    status: res.status,
    ok: res.ok,
    ...(location !== undefined ? { location } : {}),
    body: safeText,
  };
}

export type ShareFileInput =
  | { readonly kind: "fileId"; readonly fileId: string }
  | {
      readonly kind: "workspacePath";
      readonly path: string;
      readonly name?: string;
      readonly mime?: string;
      readonly sourceSessionId?: string | null;
      readonly readOnly?: boolean;
    }
  | {
      readonly kind: "auto";
      readonly target: string;
      readonly name?: string;
      readonly mime?: string;
      readonly sourceSessionId?: string | null;
      readonly readOnly?: boolean;
    };

export type ShareFileResult =
  | { readonly ok: true; readonly file: StoredFileSummary }
  | {
      readonly ok: false;
      readonly error: string;
      readonly message: string;
      readonly detail?: Record<string, unknown>;
    };

async function shareWorkspaceFile(
  deps: { readonly domain: DomainRuntime; readonly files: Files["Service"]; readonly workspace?: Workspace["Service"] },
  input: {
    readonly path: string;
    readonly name?: string;
    readonly mime?: string;
    readonly sourceSessionId?: string | null;
    readonly readOnly?: boolean;
  },
): Promise<ShareFileResult> {
  if (input.readOnly) {
    return {
      ok: false,
      error: "background_read_only",
      message: "background_read_only: shareFile workspace copy blocked",
    };
  }
  if (!deps.workspace) {
    return {
      ok: false,
      error: "workspace_not_available",
      message: "workspace_not_available",
    };
  }
  const norm = normalizeWorkspacePath(input.path);
  const text = deps.domain.runSync(deps.workspace.read(norm));
  if (text === null) {
    return {
      ok: false,
      error: "workspace_file_not_found",
      message: `workspace_file_not_found:${norm}`,
      detail: { path: norm },
    };
  }
  const fileName = input.name?.trim() || norm.split("/").pop() || "workspace-file.txt";
  const mime = input.mime?.trim() || inferMimeFromName(fileName);
  const meta = await deps.domain.runPromise(
    deps.files.put(fileName, mime, utf8Encoder.encode(text), input.sourceSessionId ?? null),
  );
  return { ok: true, file: toStoredFileSummary(meta) };
}

export async function shareFile(
  deps: { readonly domain: DomainRuntime; readonly files: Files["Service"]; readonly workspace?: Workspace["Service"] },
  input: ShareFileInput,
): Promise<ShareFileResult> {
  switch (input.kind) {
    case "fileId": {
      const meta = deps.domain.runSync(deps.files.getMeta(input.fileId));
      if (!meta) {
        return {
          ok: false,
          error: "file_not_found",
          message: `file_not_found:${input.fileId}`,
          detail: { fileId: input.fileId },
        };
      }
      return { ok: true, file: toStoredFileSummary(meta) };
    }
    case "workspacePath":
      return shareWorkspaceFile(deps, input);
    case "auto": {
      const target = input.target.trim();
      if (!target) {
        return {
          ok: false,
          error: "share_file_target_required",
          message: "share_file_target_required",
        };
      }
      const existing = deps.domain.runSync(deps.files.getMeta(target));
      if (existing) {
        return { ok: true, file: toStoredFileSummary(existing) };
      }
      return shareWorkspaceFile(deps, {
        path: target,
        name: input.name,
        mime: input.mime,
        sourceSessionId: input.sourceSessionId,
        readOnly: input.readOnly,
      });
    }
    default: {
      const _exhaustive: never = input;
      throw new Error(`unsupported_share_file_kind:${String(_exhaustive)}`);
    }
  }
}

export async function createArtifacts(
  deps: { readonly domain: DomainRuntime; readonly files: Files["Service"]; readonly workspace?: Workspace["Service"] },
  specs: readonly unknown[],
  opts?: { readonly readOnly?: boolean; readonly sourceSessionId?: string | null },
): Promise<StoredFileSummary[]> {
  if (opts?.readOnly) {
    throw new Error("background_read_only: artifact creation blocked");
  }
  const { domain, files, workspace } = deps;
  const store = {
    get: (id: string) => domain.runPromise(files.get(id)),
    put: (...args: Parameters<typeof files.put>) => domain.runPromise(files.put(...args)),
    delete: (id: string) => domain.runPromise(files.delete(id)),
  };
  const resolvers = createArtifactResolvers(store, workspace && { read: (path) => domain.runSync(workspace.read(path)) });
  const parsed = specs.map((item) => parseArtifactInput(item));
  return createStoredArtifacts(store, parsed, resolvers, opts?.sourceSessionId ?? null);
}

export type HtmlSourceResult =
  | { readonly ok: true; readonly html: string }
  | { readonly ok: false; readonly error: string };

export function resolveHtmlSource(
  domain: DomainRuntime,
  workspace: Workspace["Service"] | undefined,
  input: { readonly html?: unknown; readonly path?: unknown },
  channelId?: string | null,
): HtmlSourceResult {
  const rawHtml = typeof input.html === "string" && input.html.length > 0 ? input.html : undefined;
  const rawPath =
    typeof input.path === "string" && input.path.trim().length > 0 ? input.path : undefined;
  if ((rawHtml !== undefined) === (rawPath !== undefined)) {
    return {
      ok: false,
      error: "Pass exactly one of html or path (a /workspace/*.html file).",
    };
  }
  if (rawPath !== undefined) {
    if (!workspace) {
      return { ok: false, error: `Workspace file not found: ${rawPath}` };
    }
    try {
      const resolved = resolveWorkspacePath(rawPath, channelId);
      const content =
        domain.runSync(workspace.read(resolved)) ??
        (resolved !== normalizeWorkspacePath(rawPath) ? domain.runSync(workspace.read(rawPath)) : null);
      if (content === null) {
        return { ok: false, error: `Workspace file not found: ${rawPath}` };
      }
      return { ok: true, html: content };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }
  return { ok: true, html: rawHtml! };
}

export interface SaveRedactedMemoryInput {
  readonly kind: MemoryItemKind;
  readonly content: string;
  readonly topic?: MemoryTopic;
  readonly sourceSessionId?: string;
  readonly channelId?: string | null;
  readonly supersedesId?: string;
  readonly readOnly?: boolean;
}

export async function saveRedactedMemory(
  deps: {
    readonly memory: Memory["Service"];
    readonly domain: DomainRuntime;
    readonly vault: Vault["Service"];
    readonly isMemoryPaused?: () => boolean;
  },
  input: SaveRedactedMemoryInput,
): Promise<
  | { readonly paused: true; readonly addedIds: string[] }
  | { readonly addedIds: string[] }
> {
  if (input.readOnly) {
    throw new Error("background_read_only: memorySave is blocked during background turns");
  }
  if (deps.isMemoryPaused?.()) {
    return { paused: true, addedIds: [] };
  }
  const safeContent = await deps.domain.runPromise(deps.vault.redact(input.content));
  return deps.domain.runPromise(deps.memory.applyBatchWithEmbeddings({
    addItems: [
      {
        kind: input.kind,
        topic: input.topic ?? "other",
        content: safeContent,
        ...(input.sourceSessionId !== undefined ? { sourceSessionId: input.sourceSessionId } : {}),
        channelId: input.channelId ?? null,
        ...(input.supersedesId !== undefined ? { supersedesId: input.supersedesId } : {}),
      },
    ],
  }));
}
