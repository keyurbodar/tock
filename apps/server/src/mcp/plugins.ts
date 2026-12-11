import type { DomainRuntime } from "../platform/DomainRuntime.js";
import {
  newPluginId,
  newSkillId,
  type CatalogConnectorSpec,
  type CatalogSkillSpec,
  type PluginAgentSpec,
  type PluginCommandSpec,
  type PluginHookSpec,
  type PluginRecord,
} from "@kiko/protocol";
import type { Env } from "../env.js";
import { unzipFiltered } from "../files/zip.js";
import { runBounded } from "../lib/effect.js";
import type { Guards } from "../runtime/Guards.js";
import { deleteReturningChanged, type StoreChangeListener } from "../lib/sql.js";
import { parseFrontmatter, type Skills } from "../memory/Skills.js";
import { githubHeaders, parseGitHubRepoUrl, parseMcpJsonConnectors } from "./catalog.js";

const PLUGIN_COLUMNS =
  "slug, name, description, version, source_id, repo_url, commit_sha, manifest_json, files_json, file_paths_json, connectors_json, skills_json, commands_json, agents_json, hooks_json, categories_json, author, enabled, installed_at, updated_at";

const MAX_FILE_CHARS = 64_000;
const MAX_LAZY_CACHE_BYTES = 128 * 1024;
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const MAX_UNPACKED_TOTAL_BYTES = 10 * 1024 * 1024;
const MAX_UNPACKED_ENTRY_BYTES = 512 * 1024;
const MAX_TREE_COMPONENT_FETCHES = 24;
const REMOTE_INSPECT_TTL_MS = 15 * 60_000;

const MANIFEST_CANDIDATES = [
  ".claude-plugin/plugin.json",
  ".cursor-plugin/plugin.json",
  ".yuki-plugin/plugin.json",
  "plugin.json",
] as const;

const HOOKS_CANDIDATES = [
  ".claude-plugin/hooks.json",
  ".cursor-plugin/hooks.json",
  "hooks/hooks.json",
] as const;

interface PluginManifestShape {
  name?: string;
  description?: string;
  version?: string;
  author?: unknown;
  categories?: unknown;
  category?: unknown;
  mcpServers?: Record<string, unknown>;
  hooks?: unknown;
}

interface GitHubContentEntry {
  name: string;
  path: string;
  type: "file" | "dir" | string;
  download_url?: string | null;
}

interface GitHubTreeEntry {
  path?: string;
  type?: string;
  size?: number;
}

export interface PluginUploadResult {
  readonly kind: "plugin" | "skill";
  readonly slug: string;
  readonly name: string;
}

export interface PluginAgentMatch extends PluginAgentSpec {
  readonly pluginSlug: string;
  readonly pluginName: string;
}

export interface RemotePluginInspection {
  readonly slug: string;
  readonly name: string;
  readonly description: string;
  readonly version: string | null;
  readonly author: string | null;
  readonly categories: string[];
  readonly commitSha: string | null;
  readonly filePaths: string[];
  readonly connectors: CatalogConnectorSpec[];
  readonly skills: CatalogSkillSpec[];
  readonly commands: PluginCommandSpec[];
  readonly agents: PluginAgentSpec[];
  readonly hooks: PluginHookSpec[];
  readonly files: Record<string, string>;
}

function normalizeSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Canonical prefixed ULID minted by `newPluginId()` (`plg_01…`). */
const PLUGIN_ID_RE = /^plg_[0-9A-HJKMNP-TV-Z]{26}$/;

function isPluginId(value: string): boolean {
  return PLUGIN_ID_RE.test(value.trim());
}

/**
 * Resolve a caller-supplied slug to the stored key: a minted `plg_…` ID is
 * preserved verbatim (slugifying would lowercase/mangle its ULID body),
 * otherwise the legacy normalized slug is used.
 */
function resolvePluginSlug(raw: string): string {
  const trimmed = raw.trim();
  return isPluginId(trimmed) ? trimmed : normalizeSlug(trimmed);
}

function parseJsonSafe<T>(raw: SqlStorageValue | undefined, fallback: T): T {
  if (typeof raw !== "string" || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function normalizePluginFilePath(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes("\u0000") || trimmed.startsWith("/") || trimmed.startsWith("\\")) {
    throw new Error("invalid_plugin_file_path");
  }
  const normalized = trimmed.replace(/\\/g, "/");
  const parts = normalized.split("/");
  if (parts.some((p) => p === "" || p === "." || p === "..")) {
    throw new Error("invalid_plugin_file_path");
  }
  return parts.join("/");
}

function extractAuthor(raw: unknown): string | undefined {
  if (typeof raw === "string" && raw.trim()) return raw.trim();
  if (raw && typeof raw === "object") {
    const name = (raw as { name?: unknown }).name;
    if (typeof name === "string" && name.trim()) return name.trim();
  }
  return undefined;
}

function extractCategories(manifest: PluginManifestShape): string[] {
  const raw = manifest.categories ?? manifest.category;
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? [raw] : [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const entry of list) {
    const label = typeof entry === "string" ? entry.trim() : "";
    if (!label) continue;
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(label);
  }
  return out;
}

function fileStem(path: string): string {
  const base = path.split("/").pop() ?? path;
  return base.replace(/\.[^.]+$/, "");
}

function skillFallbackName(relPath: string, pluginSlug: string): string {
  if (relPath === "SKILL.md") return pluginSlug;
  const parts = relPath.split("/");
  return parts.length >= 2 ? parts[parts.length - 2]! : pluginSlug;
}

function isSkillMdPath(path: string): boolean {
  return path === "SKILL.md" || path.endsWith("/SKILL.md");
}

function isCommandMdPath(path: string): boolean {
  return path.startsWith("commands/") && path.toLowerCase().endsWith(".md");
}

function isAgentMdPath(path: string): boolean {
  return path.startsWith("agents/") && path.toLowerCase().endsWith(".md");
}

function parseSkillEntry(relPath: string, bodyMd: string, fallbackName: string): CatalogSkillSpec {
  let name = fallbackName;
  let description = "";
  try {
    const fm = parseFrontmatter(bodyMd);
    if (fm.name) name = fm.name;
    if (fm.description) description = fm.description;
  } catch {
    // keep fallback
  }
  return { name, description, path: relPath, bodyMd };
}

function parseCommandEntry(relPath: string, content: string): PluginCommandSpec {
  let name = fileStem(relPath);
  let description = "";
  let bodyMd = content;
  try {
    const fm = parseFrontmatter(content);
    if (fm.name) name = fm.name;
    if (fm.description) description = fm.description;
    if (fm.body.trim()) bodyMd = fm.body.trim();
  } catch {
    // keep filename fallback
  }
  return { name, description, path: relPath, bodyMd };
}

function parseAgentEntry(relPath: string, content: string): PluginAgentSpec {
  let name = fileStem(relPath);
  let description = "";
  let model: string | undefined;
  let bodyMd = content;
  try {
    const fm = parseFrontmatter(content);
    if (fm.name) name = fm.name;
    if (fm.description) description = fm.description;
    if (typeof fm.fields.model === "string" && fm.fields.model.trim()) {
      model = fm.fields.model.trim();
    }
    if (fm.body.trim()) bodyMd = fm.body.trim();
  } catch {
    // keep filename fallback
  }
  return {
    name,
    description,
    path: relPath,
    ...(model ? { model } : {}),
    bodyMd,
  };
}

function parseHooksJson(raw: unknown): PluginHookSpec[] {
  let parsed: unknown = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!parsed || typeof parsed !== "object") return [];

  const out: PluginHookSpec[] = [];
  const pushEntry = (event: string, item: Record<string, unknown>, matcher?: string): void => {
    const rawKind =
      typeof item.type === "string"
        ? item.type.toLowerCase()
        : typeof item.kind === "string"
          ? item.kind.toLowerCase()
          : "";
    const kind: PluginHookSpec["kind"] =
      rawKind === "prompt"
        ? "prompt"
        : rawKind === "command"
          ? "command"
          : typeof item.prompt === "string"
            ? "prompt"
            : typeof item.command === "string"
              ? "command"
              : "other";
    const descFromItem =
      typeof item.description === "string" && item.description.trim()
        ? item.description.trim()
        : typeof item.prompt === "string" && item.prompt.trim()
          ? item.prompt.trim().slice(0, 200)
          : matcher
            ? `Matcher: ${matcher}`
            : "";
    const command =
      typeof item.command === "string" && item.command.trim() ? item.command.trim() : undefined;
    out.push({
      event,
      kind,
      description: descFromItem,
      ...(command ? { command } : {}),
      supported: kind === "prompt",
    });
  };

  if (Array.isArray(parsed)) {
    for (const rawItem of parsed) {
      if (!rawItem || typeof rawItem !== "object") continue;
      const rec = rawItem as Record<string, unknown>;
      const event = typeof rec.event === "string" && rec.event.trim() ? rec.event.trim() : "unknown";
      pushEntry(event, rec, typeof rec.matcher === "string" ? rec.matcher : undefined);
    }
    return out;
  }

  const root = parsed as Record<string, unknown>;
  const eventMap =
    root.hooks && typeof root.hooks === "object" && !Array.isArray(root.hooks)
      ? (root.hooks as Record<string, unknown>)
      : root;

  for (const [event, value] of Object.entries(eventMap)) {
    if (event === "description" || event === "$schema" || event === "version") continue;
    const entries = Array.isArray(value) ? value : value && typeof value === "object" ? [value] : [];
    for (const rawEntry of entries) {
      if (!rawEntry || typeof rawEntry !== "object") continue;
      const entry = rawEntry as Record<string, unknown>;
      const matcher = typeof entry.matcher === "string" && entry.matcher.trim() ? entry.matcher.trim() : undefined;
      if (Array.isArray(entry.hooks)) {
        for (const sub of entry.hooks) {
          if (!sub || typeof sub !== "object") continue;
          pushEntry(event, sub as Record<string, unknown>, matcher);
        }
      } else {
        pushEntry(event, entry, matcher);
      }
    }
  }
  return out;
}

function selectComponentPathsWithinBudget(
  skillPaths: readonly string[],
  commandPaths: readonly string[],
  agentPaths: readonly string[],
  budget: number,
): { skills: string[]; commands: string[]; agents: string[] } {
  if (budget <= 0) return { skills: [], commands: [], agents: [] };
  const total = skillPaths.length + commandPaths.length + agentPaths.length;
  if (total <= budget) {
    return {
      skills: [...skillPaths],
      commands: [...commandPaths],
      agents: [...agentPaths],
    };
  }
  const agentLimit = Math.min(agentPaths.length, Math.max(4, Math.floor(budget / 4)));
  const commandLimit = Math.min(commandPaths.length, Math.max(4, Math.floor(budget / 4)));
  const remainingForSkills = Math.max(0, budget - agentLimit - commandLimit);
  const skillLimit = Math.min(skillPaths.length, remainingForSkills);

  let leftover = budget - skillLimit - commandLimit - agentLimit;
  let extraCommands = 0;
  let extraAgents = 0;
  if (leftover > 0 && commandPaths.length > commandLimit) {
    extraCommands = Math.min(leftover, commandPaths.length - commandLimit);
    leftover -= extraCommands;
  }
  if (leftover > 0 && agentPaths.length > agentLimit) {
    extraAgents = Math.min(leftover, agentPaths.length - agentLimit);
  }
  return {
    skills: skillPaths.slice(0, skillLimit),
    commands: commandPaths.slice(0, commandLimit + extraCommands),
    agents: agentPaths.slice(0, agentLimit + extraAgents),
  };
}

function decodeBase64(raw: string): Uint8Array {
  const cleaned = raw.trim().replace(/^data:[^;]+;base64,/i, "").replace(/\s+/g, "");
  if (!cleaned) throw new Error("invalid_upload_base64");
  if (cleaned.length > Math.ceil((MAX_UPLOAD_BYTES * 4) / 3) + 16) {
    throw new Error("upload_too_large");
  }
  let binary: string;
  try {
    binary = atob(cleaned);
  } catch {
    throw new Error("invalid_upload_base64");
  }
  if (binary.length > MAX_UPLOAD_BYTES) {
    throw new Error("upload_too_large");
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function stripCommonTopFolder(entries: Record<string, Uint8Array>): Record<string, Uint8Array> {
  const sanitized: Record<string, Uint8Array> = {};
  for (const [rawPath, data] of Object.entries(entries)) {
    const cleaned = rawPath.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
    if (!cleaned || cleaned.endsWith("/")) continue;
    const parts = cleaned.split("/");
    if (parts.some((p) => p === "" || p === "." || p === "..")) {
      throw new Error("invalid_archive_entry_path");
    }
    if (parts[0] === "__MACOSX" || parts.at(-1) === ".DS_Store") continue;
    sanitized[parts.join("/")] = data;
  }
  const keys = Object.keys(sanitized);
  if (keys.length === 0) return sanitized;
  const firstSegments = new Set(keys.map((k) => k.split("/")[0]));
  const allNested = keys.every((k) => k.includes("/"));
  if (allNested && firstSegments.size === 1) {
    const prefix = `${[...firstSegments][0]!}/`;
    const stripped: Record<string, Uint8Array> = {};
    for (const [k, v] of Object.entries(sanitized)) {
      stripped[k.slice(prefix.length)] = v;
    }
    return stripped;
  }
  return sanitized;
}

function encodeGitHubPath(path: string): string {
  return path
    .split("/")
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

export function findEnabledPluginAgentInSql(
  sql: SqlStorage,
  nameOrSlug: string,
): PluginAgentMatch | undefined {
  const needle = nameOrSlug.trim().toLowerCase();
  const needleSlug = normalizeSlug(nameOrSlug);
  if (!needle && !needleSlug) return undefined;

  const rows = sql
    .exec(`SELECT slug, name, agents_json FROM tock_plugins WHERE enabled = 1 ORDER BY updated_at DESC`)
    .toArray();

  for (const row of rows) {
    const pluginSlug = String(row.slug);
    const pluginName = String(row.name);
    const agents = parseJsonSafe<PluginAgentSpec[]>(row.agents_json, []);
    for (const agent of agents) {
      const agentLower = agent.name.trim().toLowerCase();
      const agentSlug = normalizeSlug(agent.name);
      const stem = agent.path ? fileStem(agent.path).toLowerCase() : "";
      const qualifiedLower = `${pluginSlug}:${agentLower}`;
      const qualifiedSlug = `${pluginSlug}:${agentSlug}`;
      if (
        agentLower === needle ||
        (needleSlug && agentSlug === needleSlug) ||
        qualifiedLower === needle ||
        qualifiedSlug === needle ||
        (stem && (stem === needle || (needleSlug && normalizeSlug(stem) === needleSlug)))
      ) {
        return { ...agent, pluginSlug, pluginName };
      }
    }
  }
  return undefined;
}

export class PluginStore {
  private readonly sql: SqlStorage;
  private readonly skills: Skills["Service"];
  private readonly guards: Guards["Service"];
  private readonly env: Pick<Env, "GITHUB_TOKEN">;
  private readonly fetcher: typeof fetch;
  private onChange?: StoreChangeListener;
  private readonly remoteInspectCache = new Map<
    string,
    { at: number; data: RemotePluginInspection }
  >();

  constructor(
    private readonly domain: DomainRuntime,
    sql: SqlStorage,
    skills: Skills["Service"],
    guards: Guards["Service"],
    env: Pick<Env, "GITHUB_TOKEN">,
    fetcher: typeof fetch = (input, init) => globalThis.fetch(input, init),
  ) {
    this.sql = sql;
    this.skills = skills;
    this.guards = guards;
    this.env = env;
    this.fetcher = fetcher;
  }

  setOnChange(listener: StoreChangeListener | undefined): void {
    this.onChange = listener;
  }

  private remainingSubrequests(): number {
    const status = this.domain.runSync(this.guards.recordSubrequest(0));
    return Math.max(0, status.limit - status.used);
  }

  private async fetchText(url: string, headers: Record<string, string>): Promise<string | null> {
    if (!this.domain.runSync(this.guards.recordSubrequest(1)).allowed) {
      throw new Error("subrequest_budget_exceeded");
    }
    const res = await this.fetcher(url, { headers });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`plugin_fetch_http_${res.status}`);
    const text = await res.text();
    if (text.includes("\u0000")) return null;
    return text.slice(0, MAX_FILE_CHARS);
  }

  list(): PluginRecord[] {
    return this.sql
      .exec(`SELECT ${PLUGIN_COLUMNS} FROM tock_plugins ORDER BY updated_at DESC`)
      .toArray()
      .map((r) => this.mapRow(r));
  }

  private getByExactSlug(slug: string): PluginRecord | undefined {
    const row = this.sql
      .exec(`SELECT ${PLUGIN_COLUMNS} FROM tock_plugins WHERE slug = ?`, slug)
      .toArray()[0];
    return row ? this.mapRow(row) : undefined;
  }

  /**
   * Look up a plugin by ID or legacy slug/name. Plugins installed without a
   * usable slug are keyed by their minted `plg_…` ID (stored in the unchanged
   * `slug` column), so an exact slug match covers the ID case; legacy slugs
   * are then tried in normalized form, then by (case-insensitive) name.
   */
  get(slugOrIdOrName: string): PluginRecord | undefined {
    const exact = this.getByExactSlug(slugOrIdOrName);
    if (exact) return exact;

    const trimmed = slugOrIdOrName.trim();
    if (!isPluginId(trimmed)) {
      const normalized = normalizeSlug(trimmed);
      if (normalized && normalized !== slugOrIdOrName) {
        const bySlug = this.getByExactSlug(normalized);
        if (bySlug) return bySlug;
      }
      const byName = this.sql
        .exec(`SELECT ${PLUGIN_COLUMNS} FROM tock_plugins WHERE LOWER(name) = LOWER(?)`, trimmed)
        .toArray()[0];
      if (byName) return this.mapRow(byName);
    }
    return undefined;
  }

  findEnabledAgent(nameOrSlug: string): PluginAgentMatch | undefined {
    return findEnabledPluginAgentInSql(this.sql, nameOrSlug);
  }

  private rawGitHubHeaders(): Record<string, string> {
    const token = this.env.GITHUB_TOKEN?.trim();
    return {
      "user-agent": "kiko-agent",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    };
  }

  private async fetchRemoteBundle(
    slug: string,
    repoUrl: string,
  ): Promise<{
    slug: string;
    repoUrl: string;
    commitSha: string | null;
    manifest: PluginManifestShape;
    files: Record<string, string>;
    filePaths: string[];
    connectors: CatalogConnectorSpec[];
    skills: CatalogSkillSpec[];
    commands: PluginCommandSpec[];
    agents: PluginAgentSpec[];
    hooks: PluginHookSpec[];
  }> {
    const gh = parseGitHubRepoUrl(repoUrl);
    if (!gh) {
      throw new Error("unsupported_plugin_repo_url");
    }

    const headers = githubHeaders(this.env);
    let commitSha: string | null = gh.ref;
    let commitFetched = false;
    if (!this.domain.runSync(this.guards.recordSubrequest(1)).allowed) {
      throw new Error("subrequest_budget_exceeded");
    }
    const commitRes = await this.fetcher(
      `https://api.github.com/repos/${gh.owner}/${gh.repo}/commits/${gh.ref}`,
      { headers },
    );
    if (commitRes.ok) {
      const body = (await commitRes.json()) as { sha?: string };
      if (body.sha) commitSha = body.sha;
      commitFetched = true;
    } else if (commitRes.status !== 404) {
      throw new Error(`plugin_commit_http_${commitRes.status}`);
    }

    const basePrefix = gh.subpath ? `${gh.subpath}/` : "";
    const encodedPrefix = gh.subpath ? `${encodeGitHubPath(gh.subpath)}/` : "";
    const rawBase = `https://raw.githubusercontent.com/${gh.owner}/${gh.repo}/${commitSha}/${encodedPrefix}`;
    const rawHeaders = this.rawGitHubHeaders();

    // Use Git Trees recursive API (1 subrequest) to index the full repo file list without blowing Worker subrequest limits.
    let treeFilePaths: string[] | null = null;
    if (commitFetched) {
      if (!this.domain.runSync(this.guards.recordSubrequest(1)).allowed) {
        throw new Error("subrequest_budget_exceeded");
      }
      const treeRes = await this.fetcher(
        `https://api.github.com/repos/${gh.owner}/${gh.repo}/git/trees/${commitSha}?recursive=1`,
        { headers },
      );
      if (treeRes.ok) {
        const body = (await treeRes.json()) as { tree?: GitHubTreeEntry[] };
        if (Array.isArray(body.tree)) {
          const paths: string[] = [];
          for (const entry of body.tree) {
            if (entry.type !== "blob" || typeof entry.path !== "string") continue;
            if (basePrefix) {
              if (!entry.path.startsWith(basePrefix)) continue;
              const rel = entry.path.slice(basePrefix.length);
              if (rel) paths.push(rel);
            } else if (entry.path) {
              paths.push(entry.path);
            }
          }
          treeFilePaths = paths.sort();
        }
      } else if (treeRes.status !== 404) {
        throw new Error(`plugin_tree_http_${treeRes.status}`);
      }
    }

    const files: Record<string, string> = {};
    let manifest: PluginManifestShape = {};
    let manifestFetched = false;
    let hooksText: string | null = null;
    let mcpJsonText: string | null = null;
    let connectorsMd: string | null = null;
    let readmeMd: string | null = null;
    const pluginSkills: CatalogSkillSpec[] = [];
    const pluginCommands: PluginCommandSpec[] = [];
    const pluginAgents: PluginAgentSpec[] = [];

    if (treeFilePaths !== null) {
      const treeSet = new Set(treeFilePaths);

      const manifestCandidate = MANIFEST_CANDIDATES.find((c) => treeSet.has(c));
      const hooksCandidate = HOOKS_CANDIDATES.find((c) => treeSet.has(c));
      const [manifestText, fetchedMcp, fetchedConnectorsMd, fetchedReadme, fetchedHooks] =
        await Promise.all([
          manifestCandidate ? this.fetchText(`${rawBase}${manifestCandidate}`, rawHeaders) : Promise.resolve(null),
          treeSet.has(".mcp.json") ? this.fetchText(`${rawBase}.mcp.json`, rawHeaders) : Promise.resolve(null),
          treeSet.has("CONNECTORS.md") ? this.fetchText(`${rawBase}CONNECTORS.md`, rawHeaders) : Promise.resolve(null),
          treeSet.has("README.md") ? this.fetchText(`${rawBase}README.md`, rawHeaders) : Promise.resolve(null),
          hooksCandidate ? this.fetchText(`${rawBase}${hooksCandidate}`, rawHeaders) : Promise.resolve(null),
        ]);

      if (manifestCandidate && manifestText) {
        files[manifestCandidate] = manifestText;
        manifestFetched = true;
        try {
          manifest = JSON.parse(manifestText) as PluginManifestShape;
        } catch {
          manifest = {};
        }
      }
      mcpJsonText = fetchedMcp;
      connectorsMd = fetchedConnectorsMd;
      readmeMd = fetchedReadme;
      hooksText = fetchedHooks;
      if (hooksCandidate && fetchedHooks) files[hooksCandidate] = fetchedHooks;

      const allSkillPaths = treeFilePaths.filter(isSkillMdPath);
      const allCommandPaths = treeFilePaths.filter(isCommandMdPath);
      const allAgentPaths = treeFilePaths.filter(isAgentMdPath);

      const componentBudget = Math.min(this.remainingSubrequests(), MAX_TREE_COMPONENT_FETCHES);
      const selected = selectComponentPathsWithinBudget(
        allSkillPaths,
        allCommandPaths,
        allAgentPaths,
        componentBudget,
      );

      const fetchPaths = [
        ...selected.skills.map((path) => ({ kind: "skill" as const, path })),
        ...selected.commands.map((path) => ({ kind: "command" as const, path })),
        ...selected.agents.map((path) => ({ kind: "agent" as const, path })),
      ];

      const loadedComponents = await runBounded(fetchPaths, 4, async (item) => {
        const text = await this.fetchText(`${rawBase}${encodeGitHubPath(item.path)}`, rawHeaders);
        return { ...item, text };
      });

      const fetchedSet = new Set<string>();
      for (const item of loadedComponents) {
        if (!item.text) continue;
        fetchedSet.add(item.path);
        files[item.path] = item.text;
        if (item.kind === "skill") {
          pluginSkills.push(parseSkillEntry(item.path, item.text, skillFallbackName(item.path, slug)));
        } else if (item.kind === "command") {
          pluginCommands.push(parseCommandEntry(item.path, item.text));
        } else {
          pluginAgents.push(parseAgentEntry(item.path, item.text));
        }
      }

      for (const path of allSkillPaths) {
        if (!fetchedSet.has(path)) {
          pluginSkills.push({ name: skillFallbackName(path, slug), description: "", path });
        }
      }
      for (const path of allCommandPaths) {
        if (!fetchedSet.has(path)) {
          pluginCommands.push({ name: fileStem(path), description: "", path });
        }
      }
      for (const path of allAgentPaths) {
        if (!fetchedSet.has(path)) {
          pluginAgents.push({ name: fileStem(path), description: "", path });
        }
      }
    } else {
      let matchedManifestPath: string | null = null;
      for (const candidate of MANIFEST_CANDIDATES) {
        const text = await this.fetchText(`${rawBase}${candidate}`, rawHeaders);
        if (text) {
          files[candidate] = text;
          matchedManifestPath = candidate;
          manifestFetched = true;
          try {
            manifest = JSON.parse(text) as PluginManifestShape;
          } catch {
            manifest = {};
          }
          break;
        }
      }

      const [fetchedMcp, fetchedConnectorsMd, fetchedReadme] = await Promise.all([
        this.fetchText(`${rawBase}.mcp.json`, rawHeaders),
        this.fetchText(`${rawBase}CONNECTORS.md`, rawHeaders),
        this.fetchText(`${rawBase}README.md`, rawHeaders),
      ]);
      mcpJsonText = fetchedMcp;
      connectorsMd = fetchedConnectorsMd;
      readmeMd = fetchedReadme;

      if (commitFetched || manifestFetched) {
        const fallbackHooks = [
          ...(matchedManifestPath === ".cursor-plugin/plugin.json"
            ? ([".cursor-plugin/hooks.json"] as const)
            : matchedManifestPath === ".claude-plugin/plugin.json"
              ? ([".claude-plugin/hooks.json"] as const)
              : []),
          "hooks/hooks.json" as const,
        ];
        for (const candidate of fallbackHooks) {
          const text = await this.fetchText(`${rawBase}${candidate}`, rawHeaders);
          if (text) {
            hooksText = text;
            files[candidate] = text;
            break;
          }
        }
      }

      const skillsDirPath = `${basePrefix}skills`;
      if (!this.domain.runSync(this.guards.recordSubrequest(1)).allowed) {
        throw new Error("subrequest_budget_exceeded");
      }
      const listRes = await this.fetcher(
        `https://api.github.com/repos/${gh.owner}/${gh.repo}/contents/${skillsDirPath}?ref=${commitSha}`,
        { headers },
      );
      if (!listRes.ok && listRes.status !== 404) {
        throw new Error(`plugin_skills_list_http_${listRes.status}`);
      }
      if (listRes.ok) {
        const entries = (await listRes.json()) as GitHubContentEntry[];
        if (Array.isArray(entries)) {
          const dirs = entries.filter((e) => e.type === "dir").slice(0, 12);
          if (dirs.length > 0 && !this.domain.runSync(this.guards.recordSubrequest(dirs.length)).allowed) {
            throw new Error("subrequest_budget_exceeded");
          }
          const loaded = await runBounded(dirs, 4, async (dir) => {
            const relPath = `skills/${dir.name}/SKILL.md`;
            const res = await this.fetcher(`${rawBase}${relPath}`, { headers: rawHeaders });
            if (res.status === 404) return null;
            if (!res.ok) throw new Error(`plugin_skill_http_${res.status}`);
            const bodyMd = (await res.text()).slice(0, MAX_FILE_CHARS);
            if (bodyMd.includes("\u0000")) return null;
            return parseSkillEntry(relPath, bodyMd, dir.name);
          });
          for (const item of loaded) {
            if (!item || !item.bodyMd) continue;
            files[item.path] = item.bodyMd;
            pluginSkills.push(item);
          }
        }
      }
    }

    if (mcpJsonText) files[".mcp.json"] = mcpJsonText;
    if (connectorsMd) files["CONNECTORS.md"] = connectorsMd;
    if (readmeMd) files["README.md"] = readmeMd;
    const connectorsFetched = Boolean(mcpJsonText || connectorsMd);

    const filePaths = treeFilePaths ?? Object.keys(files).sort();

    if (!commitFetched && !manifestFetched && !connectorsFetched && filePaths.length === 0) {
      throw new Error(`plugin_fetch_empty:${slug}`);
    }

    const connectors: CatalogConnectorSpec[] = [
      ...parseMcpJsonConnectors(mcpJsonText),
      ...(manifest.mcpServers ? parseMcpJsonConnectors({ mcpServers: manifest.mcpServers }) : []),
    ];
    const dedupedConnectors = connectors.filter(
      (c, i, arr) => arr.findIndex((x) => x.name === c.name && x.url === c.url) === i,
    );

    const hooks: PluginHookSpec[] = [
      ...parseHooksJson(hooksText),
      ...(manifest.hooks ? parseHooksJson(manifest.hooks) : []),
    ];

    return {
      slug,
      repoUrl: repoUrl.trim(),
      commitSha,
      manifest,
      files,
      filePaths,
      connectors: dedupedConnectors,
      skills: pluginSkills,
      commands: pluginCommands,
      agents: pluginAgents,
      hooks,
    };
  }

  async inspectRemote(input: { slug: string; repoUrl: string }): Promise<RemotePluginInspection> {
    const slug = resolvePluginSlug(input.slug);
    if (!slug) throw new Error("plugin_slug_required");
    const repoUrl = input.repoUrl.trim();
    const cacheKey = `${slug}::${repoUrl}`;
    const now = Date.now();
    const cached = this.remoteInspectCache.get(cacheKey);
    if (cached && now - cached.at < REMOTE_INSPECT_TTL_MS) {
      return cached.data;
    }

    const bundle = await this.fetchRemoteBundle(slug, repoUrl);
    const data: RemotePluginInspection = {
      slug: bundle.slug,
      name: bundle.manifest.name?.trim() || bundle.slug,
      description: bundle.manifest.description?.trim() || "",
      version: bundle.manifest.version?.trim() || null,
      author: extractAuthor(bundle.manifest.author) ?? null,
      categories: extractCategories(bundle.manifest),
      commitSha: bundle.commitSha,
      filePaths: bundle.filePaths,
      connectors: bundle.connectors,
      skills: bundle.skills,
      commands: bundle.commands,
      agents: bundle.agents,
      hooks: bundle.hooks,
      files: bundle.files,
    };
    this.remoteInspectCache.set(cacheKey, { at: now, data });
    return data;
  }

  async readRemoteFile(repoUrl: string, rawPath: string): Promise<{ path: string; content: string }> {
    const cleanPath = normalizePluginFilePath(rawPath);
    const gh = parseGitHubRepoUrl(repoUrl);
    if (!gh) {
      throw new Error("unsupported_plugin_repo_url");
    }

    const prefix = gh.subpath ? `${encodeGitHubPath(gh.subpath)}/` : "";
    const rawUrl = `https://raw.githubusercontent.com/${gh.owner}/${gh.repo}/${encodeURIComponent(gh.ref)}/${prefix}${encodeGitHubPath(cleanPath)}`;

    if (!this.domain.runSync(this.guards.recordSubrequest(1)).allowed) {
      throw new Error("subrequest_budget_exceeded");
    }
    const res = await this.fetcher(rawUrl, { headers: this.rawGitHubHeaders() });
    if (res.status === 404) {
      throw new Error(`plugin_file_not_found:${cleanPath}`);
    }
    if (!res.ok) {
      throw new Error(`plugin_fetch_http_${res.status}`);
    }
    const content = await res.text();
    if (content.includes("\u0000")) {
      throw new Error(`plugin_file_binary:${cleanPath}`);
    }
    return { path: cleanPath, content };
  }

  async install(input: {
    slug: string;
    repoUrl: string;
    sourceId?: string | null;
    preserveEnabled?: boolean;
    preserveInstalledAt?: number;
  }): Promise<PluginRecord> {
    // A caller-minted `plg_…` ID is preserved verbatim; a missing/unusable
    // slug mints a fresh `plg_…` ID instead of failing.
    const slug = resolvePluginSlug(input.slug) || newPluginId();

    const bundle = await this.fetchRemoteBundle(slug, input.repoUrl);
    return this.persistPlugin({
      ...bundle,
      sourceId: input.sourceId,
      preserveEnabled: input.preserveEnabled,
      preserveInstalledAt: input.preserveInstalledAt,
    });
  }

  private persistPlugin(input: {
    slug: string;
    repoUrl: string;
    sourceId?: string | null;
    commitSha: string | null;
    manifest: PluginManifestShape;
    files: Record<string, string>;
    filePaths: string[];
    connectors: CatalogConnectorSpec[];
    skills: CatalogSkillSpec[];
    commands: PluginCommandSpec[];
    agents: PluginAgentSpec[];
    hooks: PluginHookSpec[];
    preserveEnabled?: boolean;
    preserveInstalledAt?: number;
  }): PluginRecord {
    const now = Date.now();
    // Exact match only: input.slug is already the canonical stored key, and a
    // broad name lookup could match a different plugin.
    const existing = this.getByExactSlug(input.slug);
    const enabled =
      input.preserveEnabled !== undefined ? input.preserveEnabled : (existing?.enabled ?? true);
    const installedAt = input.preserveInstalledAt ?? existing?.installedAt ?? now;
    const name = input.manifest.name?.trim() || input.slug;
    const description = input.manifest.description?.trim() || "";
    const version = input.manifest.version?.trim() || "0.0.0";
    const categories = extractCategories(input.manifest);
    const author = extractAuthor(input.manifest.author) ?? null;

    this.sql.exec(
      `INSERT INTO tock_plugins
        (slug, name, description, version, source_id, repo_url, commit_sha, manifest_json, files_json, file_paths_json, connectors_json, skills_json, commands_json, agents_json, hooks_json, categories_json, author, enabled, installed_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(slug) DO UPDATE SET
         name = excluded.name,
         description = excluded.description,
         version = excluded.version,
         source_id = excluded.source_id,
         repo_url = excluded.repo_url,
         commit_sha = excluded.commit_sha,
         manifest_json = excluded.manifest_json,
         files_json = excluded.files_json,
         file_paths_json = excluded.file_paths_json,
         connectors_json = excluded.connectors_json,
         skills_json = excluded.skills_json,
         commands_json = excluded.commands_json,
         agents_json = excluded.agents_json,
         hooks_json = excluded.hooks_json,
         categories_json = excluded.categories_json,
         author = excluded.author,
         enabled = excluded.enabled,
         updated_at = excluded.updated_at`,
      input.slug,
      name,
      description,
      version,
      input.sourceId ?? existing?.sourceId ?? null,
      input.repoUrl,
      input.commitSha,
      JSON.stringify(input.manifest),
      JSON.stringify(input.files),
      JSON.stringify(input.filePaths),
      JSON.stringify(input.connectors),
      JSON.stringify(input.skills.map(({ bodyMd: _body, ...meta }) => meta)),
      JSON.stringify(input.commands),
      JSON.stringify(input.agents),
      JSON.stringify(input.hooks),
      JSON.stringify(categories),
      author,
      enabled ? 1 : 0,
      installedAt,
      now,
    );

    const pluginSource = `plugin:${input.slug}`;
    const prevOwned = this.domain.runSync(this.skills
      .list())
      .filter((s) => s.source === pluginSource)
      .map((s) => s.name);
    const syncedNames = new Set<string>();
    for (const sk of input.skills) {
      if (!sk.bodyMd) continue;
      const saved = this.domain.runSync(this.skills.upsert({
        name: sk.name,
        description: sk.description,
        source: pluginSource,
        commitSha: input.commitSha,
        bodyMd: sk.bodyMd,
        files: sk.files ?? {},
        enabled,
      }));
      if (saved.source === pluginSource) {
        syncedNames.add(saved.name);
      }
    }
    for (const oldName of prevOwned) {
      if (!syncedNames.has(oldName)) {
        this.domain.runSync(this.skills.delete(oldName));
      }
    }

    this.onChange?.({ action: "upsert", id: input.slug });
    return this.getByExactSlug(input.slug)!;
  }

  async readFile(slugOrIdOrName: string, rawPath: string): Promise<{ path: string; content: string }> {
    const cleanPath = normalizePluginFilePath(rawPath);
    const plugin = this.get(slugOrIdOrName);
    if (!plugin) throw new Error(`plugin_not_found:${slugOrIdOrName}`);

    if (Object.prototype.hasOwnProperty.call(plugin.files, cleanPath)) {
      return { path: cleanPath, content: plugin.files[cleanPath]! };
    }

    if (plugin.repoUrl.startsWith("upload://")) {
      throw new Error(`plugin_file_not_found:${cleanPath}`);
    }

    const gh = parseGitHubRepoUrl(plugin.repoUrl);
    if (!gh) {
      throw new Error(`plugin_file_not_found:${cleanPath}`);
    }

    const ref = plugin.commitSha || gh.ref || "main";
    const prefix = gh.subpath ? `${encodeGitHubPath(gh.subpath)}/` : "";
    const rawUrl = `https://raw.githubusercontent.com/${gh.owner}/${gh.repo}/${ref}/${prefix}${encodeGitHubPath(cleanPath)}`;

    if (!this.domain.runSync(this.guards.recordSubrequest(1)).allowed) {
      throw new Error("subrequest_budget_exceeded");
    }
    const res = await this.fetcher(rawUrl, { headers: { "user-agent": "kiko-agent" } });
    if (res.status === 404) {
      throw new Error(`plugin_file_not_found:${cleanPath}`);
    }
    if (!res.ok) {
      throw new Error(`plugin_fetch_http_${res.status}`);
    }
    const content = await res.text();
    if (content.includes("\u0000")) {
      throw new Error(`plugin_file_binary:${cleanPath}`);
    }

    const byteLength = new TextEncoder().encode(content).byteLength;
    if (byteLength <= MAX_LAZY_CACHE_BYTES) {
      const nextFiles = { ...plugin.files, [cleanPath]: content };
      const existingPaths = plugin.filePaths ?? [];
      const nextPaths = existingPaths.includes(cleanPath)
        ? existingPaths
        : [...existingPaths, cleanPath].sort();
      this.sql.exec(
        `UPDATE tock_plugins SET files_json = ?, file_paths_json = ?, updated_at = ? WHERE slug = ?`,
        JSON.stringify(nextFiles),
        JSON.stringify(nextPaths),
        Date.now(),
        plugin.slug,
      );
    }

    return { path: cleanPath, content };
  }

  async uploadArchive(filename: string, contentBase64: string): Promise<PluginUploadResult> {
    const cleanFilename = filename.trim().split(/[/\\]/).pop() || "";
    if (!cleanFilename) throw new Error("upload_filename_required");
    const lowerName = cleanFilename.toLowerCase();
    const bytes = decodeBase64(contentBase64);
    const decoder = new TextDecoder();

    if (lowerName.endsWith(".md")) {
      const text = decoder.decode(bytes);
      if (text.includes("\u0000")) throw new Error("invalid_markdown_upload");
      let parsedName: string | undefined;
      let parsedDesc: string | undefined;
      try {
        const fm = parseFrontmatter(text);
        parsedName = fm.name;
        parsedDesc = fm.description;
      } catch {
        // fallback to filename
      }
      const fallbackName = normalizeSlug(fileStem(cleanFilename)) || newSkillId();
      const saved = this.domain.runSync(this.skills.upsert({
        name: parsedName || fallbackName,
        description: parsedDesc,
        source: "upload",
        bodyMd: text.slice(0, MAX_FILE_CHARS),
      }));
      return {
        kind: "skill",
        slug: saved.name,
        name: parsedName?.trim() || saved.name,
      };
    }

    if (!lowerName.endsWith(".zip") && !lowerName.endsWith(".skill")) {
      throw new Error("unsupported_upload_format");
    }

    const rawEntries = await unzipFiltered(bytes, {
      maxEntryBytes: MAX_UNPACKED_ENTRY_BYTES,
      maxTotalBytes: MAX_UNPACKED_TOTAL_BYTES,
      acceptName: (name) =>
        !name.endsWith("/") &&
        !name.startsWith("__MACOSX/") &&
        !name.includes("/__MACOSX/") &&
        !name.split("/").some((part) => part === ".DS_Store"),
    });
    const entries = stripCommonTopFolder(rawEntries);
    const filePaths = Object.keys(entries).sort();
    if (filePaths.length === 0) {
      throw new Error("archive_missing_plugin_or_skill_manifest");
    }

    const files: Record<string, string> = {};
    for (const path of filePaths) {
      const text = decoder.decode(entries[path]!);
      if (!text.includes("\u0000")) {
        files[path] = text.slice(0, MAX_FILE_CHARS);
      }
    }

    const manifestPath = MANIFEST_CANDIDATES.find((c) => c in files);
    const hooksPath = HOOKS_CANDIDATES.find((c) => c in files);
    const commandPaths = filePaths.filter(isCommandMdPath);
    const agentPaths = filePaths.filter(isAgentMdPath);
    const skillPaths = filePaths.filter(isSkillMdPath);
    const nestedSkillPaths = skillPaths.filter((p) => p !== "SKILL.md");

    const isPluginArchive =
      Boolean(manifestPath) ||
      Boolean(hooksPath) ||
      ".mcp.json" in files ||
      commandPaths.length > 0 ||
      agentPaths.length > 0 ||
      nestedSkillPaths.length > 1;

    if (isPluginArchive) {
      let manifest: PluginManifestShape = {};
      if (manifestPath && files[manifestPath]) {
        try {
          manifest = JSON.parse(files[manifestPath]!) as PluginManifestShape;
        } catch {
          manifest = {};
        }
      }
      const slug =
        normalizeSlug(manifest.name || fileStem(cleanFilename)) || newPluginId();

      const connectors: CatalogConnectorSpec[] = [
        ...parseMcpJsonConnectors(files[".mcp.json"]),
        ...(manifest.mcpServers ? parseMcpJsonConnectors({ mcpServers: manifest.mcpServers }) : []),
      ];
      const dedupedConnectors = connectors.filter(
        (c, i, arr) => arr.findIndex((x) => x.name === c.name && x.url === c.url) === i,
      );

      const pluginSkills: CatalogSkillSpec[] = [];
      for (const sp of skillPaths) {
        const bodyMd = files[sp];
        if (!bodyMd) continue;
        const skillDir = sp.includes("/") ? sp.slice(0, sp.lastIndexOf("/") + 1) : "";
        const companionFiles: Record<string, string> = {};
        if (skillDir) {
          for (const [fp, content] of Object.entries(files)) {
            if (fp !== sp && fp.startsWith(skillDir)) {
              companionFiles[fp.slice(skillDir.length)] = content;
            }
          }
        }
        const entry = parseSkillEntry(sp, bodyMd, skillFallbackName(sp, slug));
        pluginSkills.push({
          ...entry,
          ...(Object.keys(companionFiles).length > 0 ? { files: companionFiles } : {}),
        });
      }

      const pluginCommands = commandPaths
        .filter((p) => p in files)
        .map((p) => parseCommandEntry(p, files[p]!));
      const pluginAgents = agentPaths
        .filter((p) => p in files)
        .map((p) => parseAgentEntry(p, files[p]!));
      const hooks: PluginHookSpec[] = [
        ...(hooksPath ? parseHooksJson(files[hooksPath]) : []),
        ...(manifest.hooks ? parseHooksJson(manifest.hooks) : []),
      ];

      const saved = this.persistPlugin({
        slug,
        repoUrl: `upload://${cleanFilename}`,
        sourceId: null,
        commitSha: null,
        manifest,
        files,
        filePaths,
        connectors: dedupedConnectors,
        skills: pluginSkills,
        commands: pluginCommands,
        agents: pluginAgents,
        hooks,
      });
      return { kind: "plugin", slug: saved.slug, name: saved.name };
    }

    if (skillPaths.length === 1) {
      const skillPath = skillPaths[0]!;
      const bodyMd = files[skillPath];
      if (!bodyMd) {
        throw new Error("archive_missing_plugin_or_skill_manifest");
      }
      const skillDir = skillPath.includes("/") ? skillPath.slice(0, skillPath.lastIndexOf("/") + 1) : "";
      const companionFiles: Record<string, string> = {};
      for (const [fp, content] of Object.entries(files)) {
        if (fp === skillPath) continue;
        if (skillDir) {
          if (fp.startsWith(skillDir)) companionFiles[fp.slice(skillDir.length)] = content;
        } else {
          companionFiles[fp] = content;
        }
      }
      const fallback = normalizeSlug(skillFallbackName(skillPath, fileStem(cleanFilename))) || newSkillId();
      const parsed = parseSkillEntry(skillPath, bodyMd, fallback);
      const saved = this.domain.runSync(this.skills.upsert({
        name: parsed.name || fallback,
        description: parsed.description,
        source: "upload",
        bodyMd,
        files: companionFiles,
      }));
      return {
        kind: "skill",
        slug: saved.name,
        name: parsed.name || saved.name,
      };
    }

    throw new Error("archive_missing_plugin_or_skill_manifest");
  }

  toggle(slugOrIdOrName: string, enabled: boolean): PluginRecord {
    const existing = this.get(slugOrIdOrName);
    if (!existing) throw new Error(`plugin_not_found:${slugOrIdOrName}`);
    const slug = existing.slug;
    this.sql.exec(
      `UPDATE tock_plugins SET enabled = ?, updated_at = ? WHERE slug = ?`,
      enabled ? 1 : 0,
      Date.now(),
      slug,
    );
    this.domain.runSync(this.skills.setEnabledBySource(`plugin:${slug}`, enabled));
    this.onChange?.({ action: "upsert", id: slug });
    return this.getByExactSlug(slug)!;
  }

  uninstall(slugOrIdOrName: string): boolean {
    const existing = this.get(slugOrIdOrName);
    const slug = existing?.slug ?? slugOrIdOrName;
    const deleted = deleteReturningChanged(this.sql, `DELETE FROM tock_plugins WHERE slug = ?`, slug);
    this.domain.runSync(this.skills.deleteBySource(`plugin:${slug}`));
    if (deleted) this.onChange?.({ action: "delete", id: slug });
    return deleted;
  }

  uninstallBySource(sourceId: string): number {
    const slugs = this.sql
      .exec<{ slug: string }>(`SELECT slug FROM tock_plugins WHERE source_id = ?`, sourceId)
      .toArray()
      .map((r) => r.slug);
    let count = 0;
    for (const slug of slugs) {
      if (this.uninstall(slug)) count += 1;
    }
    return count;
  }

  async refresh(slugOrIdOrName: string): Promise<PluginRecord> {
    const existing = this.get(slugOrIdOrName);
    if (!existing) throw new Error(`plugin_not_found:${slugOrIdOrName}`);
    return this.install({
      slug: existing.slug,
      repoUrl: existing.repoUrl,
      sourceId: existing.sourceId,
      preserveEnabled: existing.enabled,
      preserveInstalledAt: existing.installedAt,
    });
  }

  private mapRow(r: Record<string, SqlStorageValue>): PluginRecord {
    const files = parseJsonSafe<Record<string, string>>(r.files_json, {});
    const storedFilePaths = parseJsonSafe<string[]>(r.file_paths_json, []);
    const filePaths = storedFilePaths.length > 0 ? storedFilePaths : Object.keys(files).sort();
    const author = typeof r.author === "string" && r.author.trim() ? r.author.trim() : undefined;
    return {
      slug: String(r.slug),
      name: String(r.name),
      description: String(r.description ?? ""),
      version: String(r.version ?? "0.0.0"),
      sourceId: r.source_id ? String(r.source_id) : null,
      repoUrl: String(r.repo_url),
      commitSha: r.commit_sha ? String(r.commit_sha) : null,
      files,
      filePaths,
      connectors: parseJsonSafe<CatalogConnectorSpec[]>(r.connectors_json, []),
      skills: parseJsonSafe<CatalogSkillSpec[]>(r.skills_json, []),
      commands: parseJsonSafe<PluginCommandSpec[]>(r.commands_json, []),
      agents: parseJsonSafe<PluginAgentSpec[]>(r.agents_json, []),
      hooks: parseJsonSafe<PluginHookSpec[]>(r.hooks_json, []),
      categories: parseJsonSafe<string[]>(r.categories_json, []),
      ...(author ? { author } : {}),
      enabled: Number(r.enabled) === 1,
      installedAt: Number(r.installed_at),
      updatedAt: Number(r.updated_at),
    };
  }
}
