import type {
  CatalogExploreResponse,
  CatalogItem,
  CatalogItemKind,
  CatalogSourceKind,
  CatalogSourceRecord,
  PluginRecord,
} from "@tock/protocol";
import type { Env } from "../env.js";
import { runBounded, runSettledBounded } from "../lib/effect.js";
import type { ExecutionGuards } from "../lib/guards.js";
import { deleteReturningChanged, type StoreChangeListener } from "../lib/sql.js";
import { parseFrontmatter } from "../memory/skills.js";
import type { McpServerView, SkillRecord } from "../types.js";
import {
  githubHeaders,
  hostOf,
  isOfficialRegistryEndpoint,
  MANAGED_HUBS,
  parseGitHubRepoUrl,
  parseMcpJsonConnectors,
  sameEndpoint,
} from "./catalog.js";

const SOURCE_COLUMNS = "id, kind, label, url, enabled, etag, cached_json, fetched_at, last_error";
export const CATALOG_TTL_MS = 15 * 60_000;

interface SourceRow extends CatalogSourceRecord {
  cachedJson: string | null;
}

interface CatalogStoreDeps {
  readonly listMcpViews: () => McpServerView[];
  readonly listPlugins: () => PluginRecord[];
  readonly listSkills: () => SkillRecord[];
}

function validateSourceUrl(url: string): string {
  const trimmed = url.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("invalid_catalog_source_url");
  }
  const isLocal = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLocal)) {
    throw new Error("catalog_source_url_must_be_https");
  }
  return trimmed;
}

function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function parseCachedItems(raw: string | null): CatalogItem[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CatalogItem[]) : [];
  } catch {
    return [];
  }
}

function normalizeRegistryServers(
  source: CatalogSourceRecord,
  body: { servers?: Array<{ server?: Record<string, unknown> }> },
): CatalogItem[] {
  const items: CatalogItem[] = [];
  const seen = new Set<string>();
  for (const entry of body.servers ?? []) {
    const srv = entry?.server;
    if (!srv || typeof srv.name !== "string" || !Array.isArray(srv.remotes)) continue;
    const remote = (srv.remotes as Array<Record<string, unknown>>).find(
      (r) =>
        (r.type === "streamable-http" || r.type === "sse") &&
        typeof r.url === "string" &&
        r.url.startsWith("https://"),
    );
    if (!remote || typeof remote.url !== "string") continue;
    const key = remote.url.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const headers = Array.isArray(remote.headers) ? (remote.headers as Array<Record<string, unknown>>) : [];
    const hasSecret = headers.some((h) => Boolean(h.isSecret || h.isRequired));
    const official = isOfficialRegistryEndpoint(srv.name, remote.url);
    const websiteUrl = typeof srv.websiteUrl === "string" ? srv.websiteUrl : undefined;
    const repoObj = srv.repository && typeof srv.repository === "object" ? (srv.repository as Record<string, unknown>) : undefined;
    const repoUrl = typeof repoObj?.url === "string" ? repoObj.url : undefined;
    const publisher = (srv.name.split("/")[0] ?? "").split(".").reverse().join(".") || hostOf(remote.url);
    const title = typeof srv.title === "string" && srv.title.trim() ? srv.title.trim() : (srv.name.split("/").pop() || srv.name);
    items.push({
      id: `connector:${source.id}:${srv.name}`,
      slug: slugify(srv.name),
      kind: "connector",
      name: title,
      description: typeof srv.description === "string" ? srv.description.trim().slice(0, 240) : "",
      publisher,
      verified: official,
      official,
      categories: ["MCP Registry"],
      sourceId: source.id,
      sourceLabel: source.label,
      ...(repoUrl ? { repoUrl } : {}),
      ...(websiteUrl ? { websiteUrl, docsUrl: websiteUrl } : repoUrl ? { docsUrl: repoUrl } : {}),
      connectorUrl: remote.url,
      authMode: hasSecret ? "headers" : remote.type === "sse" ? "sse" : "oauth",
    });
  }
  return items;
}

function normalizeMarketplacePlugins(
  source: CatalogSourceRecord,
  ownerRepoUrl: string,
  body: Record<string, unknown>,
): CatalogItem[] {
  const list = Array.isArray(body.plugins)
    ? body.plugins
    : Array.isArray(body.items)
      ? body.items
      : [];
  const items: CatalogItem[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const rec = raw as Record<string, unknown>;
    const name = typeof rec.name === "string" ? rec.name.trim() : "";
    if (!name) continue;
    const slug = slugify(typeof rec.slug === "string" && rec.slug ? rec.slug : name);
    const relSource = typeof rec.source === "string" ? rec.source.replace(/^\.\/+/, "").replace(/^\/+|\/+$/g, "") : "";
    const repoUrl =
      typeof rec.repoUrl === "string" && rec.repoUrl
        ? rec.repoUrl
        : relSource && ownerRepoUrl.includes("github.com/")
          ? `${ownerRepoUrl.replace(/\/+$/, "")}/tree/main/${relSource}`
          : ownerRepoUrl;
    const kind: CatalogItemKind =
      rec.kind === "connector" || rec.kind === "skill" || rec.kind === "plugin" ? rec.kind : "plugin";
    const categories = Array.isArray(rec.categories)
      ? rec.categories.filter((c): c is string => typeof c === "string" && c.trim().length > 0)
      : typeof rec.category === "string" && rec.category.trim()
        ? [rec.category.trim()]
        : ["Plugins"];
    const connectors = rec.mcpServers
      ? parseMcpJsonConnectors({ mcpServers: rec.mcpServers })
      : Array.isArray(rec.connectors)
        ? (rec.connectors as CatalogItem["connectors"])
        : undefined;
    items.push({
      id: `${kind}:${source.id}:${slug}`,
      slug,
      kind,
      name,
      description: typeof rec.description === "string" ? rec.description.trim() : "",
      ...(typeof rec.longDescription === "string" ? { longDescription: rec.longDescription } : {}),
      publisher: typeof rec.publisher === "string" ? rec.publisher : (typeof rec.author === "string" ? rec.author : source.label),
      verified: Boolean(rec.verified ?? source.id.startsWith("default:")),
      official: Boolean(rec.official ?? source.id.startsWith("default:")),
      categories,
      sourceId: source.id,
      sourceLabel: source.label,
      repoUrl,
      ...(typeof rec.version === "string" ? { version: rec.version } : {}),
      ...(typeof rec.docsUrl === "string" ? { docsUrl: rec.docsUrl } : {}),
      ...(typeof rec.websiteUrl === "string" ? { websiteUrl: rec.websiteUrl } : {}),
      ...(typeof rec.connectorUrl === "string" ? { connectorUrl: rec.connectorUrl } : {}),
      ...(connectors ? { connectors } : {}),
      ...(Array.isArray(rec.skills) ? { skills: rec.skills as CatalogItem["skills"] } : {}),
      ...(Array.isArray(rec.tryPrompts) ? { tryPrompts: rec.tryPrompts.filter((p): p is string => typeof p === "string") } : {}),
    });
  }
  return items;
}

export class CatalogStore {
  private readonly sql: SqlStorage;
  private readonly guards: ExecutionGuards;
  private readonly env: Pick<Env, "GITHUB_TOKEN">;
  private readonly deps: CatalogStoreDeps;
  private readonly fetcher: typeof fetch;
  private onChange?: StoreChangeListener;

  constructor(
    sql: SqlStorage,
    guards: ExecutionGuards,
    env: Pick<Env, "GITHUB_TOKEN">,
    deps: CatalogStoreDeps,
    fetcher: typeof fetch = fetch,
  ) {
    this.sql = sql;
    this.guards = guards;
    this.env = env;
    this.deps = deps;
    this.fetcher = fetcher;
  }

  setOnChange(listener: StoreChangeListener | undefined): void {
    this.onChange = listener;
  }

  listSources(): CatalogSourceRecord[] {
    return this.listSourceRows().map(({ cachedJson: _cached, ...rec }) => rec);
  }

  private listSourceRows(): SourceRow[] {
    return this.sql
      .exec(`SELECT ${SOURCE_COLUMNS} FROM tock_catalog_sources ORDER BY id ASC`)
      .toArray()
      .map((r) => this.mapRow(r));
  }

  private getSourceRow(id: string): SourceRow | undefined {
    const row = this.sql
      .exec(`SELECT ${SOURCE_COLUMNS} FROM tock_catalog_sources WHERE id = ?`, id)
      .toArray()[0];
    return row ? this.mapRow(row) : undefined;
  }

  addSource(input: { kind: CatalogSourceKind; label: string; url: string }): CatalogSourceRecord {
    const url = validateSourceUrl(input.url);
    const label = input.label.trim();
    if (!label) throw new Error("catalog_source_label_required");
    const id = `src:${crypto.randomUUID().slice(0, 8)}`;
    this.sql.exec(
      `INSERT INTO tock_catalog_sources (id, kind, label, url, enabled) VALUES (?, ?, ?, ?, 1)`,
      id,
      input.kind,
      label,
      url,
    );
    this.onChange?.({ action: "upsert", id });
    const { cachedJson: _cached, ...rec } = this.getSourceRow(id)!;
    return rec;
  }

  toggleSource(id: string, enabled: boolean): CatalogSourceRecord {
    const existing = this.getSourceRow(id);
    if (!existing) throw new Error(`catalog_source_not_found:${id}`);
    this.sql.exec(`UPDATE tock_catalog_sources SET enabled = ? WHERE id = ?`, enabled ? 1 : 0, id);
    this.onChange?.({ action: "upsert", id });
    const { cachedJson: _cached, ...rec } = this.getSourceRow(id)!;
    return rec;
  }

  removeSource(id: string): boolean {
    const deleted = deleteReturningChanged(this.sql, `DELETE FROM tock_catalog_sources WHERE id = ?`, id);
    if (deleted) this.onChange?.({ action: "delete", id });
    return deleted;
  }

  async refresh(sourceId?: string): Promise<{ refreshed: number; sources: CatalogSourceRecord[] }> {
    const targets = sourceId
      ? this.listSourceRows().filter((s) => s.id === sourceId)
      : this.listSourceRows().filter((s) => s.enabled);
    if (sourceId && targets.length === 0) {
      throw new Error(`catalog_source_not_found:${sourceId}`);
    }
    const settled = await runSettledBounded(targets, 4, (source) => this.fetchSource(source, true));
    const refreshed = settled.filter((r) => r.ok).length;
    this.onChange?.({ action: "refresh", id: sourceId ?? null });
    return { refreshed, sources: this.listSources() };
  }

  async explore(opts?: {
    query?: string;
    kind?: "all" | "connector" | "plugin" | "skill";
    category?: string;
    forceRefresh?: boolean;
  }): Promise<CatalogExploreResponse> {
    const now = Date.now();
    const enabledSources = this.listSourceRows().filter((s) => s.enabled);
    const stale = enabledSources.filter(
      (s) => opts?.forceRefresh || !s.cachedJson || !s.fetchedAt || now - s.fetchedAt > CATALOG_TTL_MS,
    );
    if (stale.length > 0) {
      await runSettledBounded(stale, 4, (source) => this.fetchSource(source, Boolean(opts?.forceRefresh)));
    }

    const freshRows = this.listSourceRows();
    const mcpViews = this.deps.listMcpViews();
    const plugins = this.deps.listPlugins();
    const skills = this.deps.listSkills();
    const pluginBySlug = new Map(plugins.map((p) => [p.slug, p]));
    const skillByName = new Map(skills.map((s) => [s.name, s]));

    const allItems: CatalogItem[] = [];
    for (const row of freshRows) {
      if (!row.enabled) continue;
      for (const item of parseCachedItems(row.cachedJson)) {
        if (item.kind === "connector" && item.connectorUrl) {
          const match = mcpViews.find((v) => sameEndpoint(v.url, item.connectorUrl!));
          allItems.push({
            ...item,
            connected: Boolean(match && match.enabled),
            enabled: match?.enabled,
          });
        } else if (item.kind === "plugin") {
          const match = pluginBySlug.get(item.slug);
          allItems.push({
            ...item,
            installed: Boolean(match),
            enabled: match?.enabled,
          });
        } else if (item.kind === "skill") {
          const match = skillByName.get(item.slug) ?? skillByName.get(item.name);
          allItems.push({
            ...item,
            installed: Boolean(match),
            enabled: match?.enabled,
          });
        } else {
          allItems.push(item);
        }
      }
    }

    const categorySet = new Set<string>();
    for (const item of allItems) {
      for (const cat of item.categories) categorySet.add(cat);
    }

    const q = opts?.query?.trim().toLowerCase() ?? "";
    const kindFilter = opts?.kind && opts.kind !== "all" ? opts.kind : null;
    const categoryFilter = opts?.category?.trim().toLowerCase() ?? "";

    const filtered = allItems.filter((item) => {
      if (kindFilter && item.kind !== kindFilter) return false;
      if (categoryFilter && !item.categories.some((c) => c.toLowerCase() === categoryFilter || slugify(c) === categoryFilter)) {
        return false;
      }
      if (q) {
        const hay = `${item.name} ${item.description} ${item.publisher} ${item.categories.join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return {
      items: filtered,
      categories: [...categorySet].sort((a, b) => a.localeCompare(b)),
      sources: freshRows.map(({ cachedJson: _c, ...rec }) => rec),
      managedHubs: [...MANAGED_HUBS],
      fetchedAt: Date.now(),
    };
  }

  private async fetchSource(source: SourceRow, useEtag: boolean): Promise<void> {
    const now = Date.now();
    try {
      const etagToSend = useEtag ? source.etag : source.etag;
      let result: { notModified: true; etag: string | null } | { notModified: false; items: CatalogItem[]; etag: string | null };
      switch (source.kind) {
        case "mcp-registry":
          result = await this.fetchMcpRegistry(source, etagToSend);
          break;
        case "github-marketplace":
          result = await this.fetchGitHubMarketplace(source, etagToSend);
          break;
        case "github-skills":
          result = await this.fetchGitHubSkills(source, etagToSend);
          break;
        case "manifest-url":
          result = await this.fetchManifestUrl(source, etagToSend);
          break;
      }
      if (result.notModified) {
        this.sql.exec(
          `UPDATE tock_catalog_sources SET fetched_at = ?, last_error = NULL, etag = COALESCE(?, etag) WHERE id = ?`,
          now,
          result.etag,
          source.id,
        );
      } else {
        this.sql.exec(
          `UPDATE tock_catalog_sources SET etag = ?, cached_json = ?, fetched_at = ?, last_error = NULL WHERE id = ?`,
          result.etag,
          JSON.stringify(result.items),
          now,
          source.id,
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.sql.exec(
        `UPDATE tock_catalog_sources SET last_error = ? WHERE id = ?`,
        msg.slice(0, 500),
        source.id,
      );
      throw err;
    }
  }

  private async fetchMcpRegistry(
    source: SourceRow,
    etag: string | null,
  ): Promise<{ notModified: true; etag: string | null } | { notModified: false; items: CatalogItem[]; etag: string | null }> {
    if (!this.guards.recordSubrequest(1).allowed) throw new Error("subrequest_budget_exceeded");
    const sep = source.url.includes("?") ? "&" : "?";
    const res = await this.fetcher(`${source.url}${sep}limit=50`, {
      headers: {
        accept: "application/json",
        "user-agent": "tock-agent",
        ...(etag ? { "if-none-match": etag } : {}),
      },
    });
    if (res.status === 304) return { notModified: true, etag: res.headers.get("etag") };
    if (!res.ok) throw new Error(`mcp_registry_http_${res.status}`);
    const body = (await res.json()) as { servers?: Array<{ server?: Record<string, unknown> }> };
    return { notModified: false, items: normalizeRegistryServers(source, body), etag: res.headers.get("etag") };
  }

  private async fetchGitHubMarketplace(
    source: SourceRow,
    etag: string | null,
  ): Promise<{ notModified: true; etag: string | null } | { notModified: false; items: CatalogItem[]; etag: string | null }> {
    const gh = parseGitHubRepoUrl(source.url);
    if (!gh) throw new Error("invalid_github_marketplace_url");
    if (!this.guards.recordSubrequest(1).allowed) throw new Error("subrequest_budget_exceeded");
    const rawUrl = `https://raw.githubusercontent.com/${gh.owner}/${gh.repo}/${gh.ref}/.claude-plugin/marketplace.json`;
    const res = await this.fetcher(rawUrl, {
      headers: {
        accept: "application/json",
        "user-agent": "tock-agent",
        ...(etag ? { "if-none-match": etag } : {}),
      },
    });
    if (res.status === 304) return { notModified: true, etag: res.headers.get("etag") };
    if (res.ok) {
      const body = (await res.json()) as Record<string, unknown>;
      return {
        notModified: false,
        items: normalizeMarketplacePlugins(source, source.url, body),
        etag: res.headers.get("etag"),
      };
    }
    if (!this.guards.recordSubrequest(1).allowed) throw new Error("subrequest_budget_exceeded");
    const apiRes = await this.fetcher(
      `https://api.github.com/repos/${gh.owner}/${gh.repo}/contents?ref=${gh.ref}`,
      { headers: githubHeaders(this.env, etag) },
    );
    if (apiRes.status === 304) return { notModified: true, etag: apiRes.headers.get("etag") };
    if (!apiRes.ok) throw new Error(`github_marketplace_http_${apiRes.status}`);
    const entries = (await apiRes.json()) as Array<{ name: string; type: string }>;
    const dirs = Array.isArray(entries)
      ? entries.filter((e) => e.type === "dir" && !e.name.startsWith(".")).slice(0, 12)
      : [];
    const items: CatalogItem[] = [];
    const fetched = await runBounded(dirs, 4, async (dir) => {
      for (const candidate of [".claude-plugin/plugin.json", ".yuki-plugin/plugin.json", "plugin.json"]) {
        if (!this.guards.recordSubrequest(1).allowed) return null;
        const pRes = await this.fetcher(
          `https://raw.githubusercontent.com/${gh.owner}/${gh.repo}/${gh.ref}/${dir.name}/${candidate}`,
          { headers: { "user-agent": "tock-agent" } },
        );
        if (!pRes.ok) continue;
        const manifest = (await pRes.json()) as Record<string, unknown>;
        return { dir: dir.name, manifest };
      }
      return null;
    });
    for (const hit of fetched) {
      if (!hit) continue;
      const slug = slugify(hit.dir);
      items.push({
        id: `plugin:${source.id}:${slug}`,
        slug,
        kind: "plugin",
        name: typeof hit.manifest.name === "string" ? hit.manifest.name : hit.dir,
        description: typeof hit.manifest.description === "string" ? hit.manifest.description : "",
        publisher: gh.owner,
        verified: source.id.startsWith("default:"),
        official: source.id.startsWith("default:"),
        categories: ["Plugins"],
        sourceId: source.id,
        sourceLabel: source.label,
        repoUrl: `https://github.com/${gh.owner}/${gh.repo}/tree/${gh.ref}/${hit.dir}`,
        ...(typeof hit.manifest.version === "string" ? { version: hit.manifest.version } : {}),
      });
    }
    return { notModified: false, items, etag: apiRes.headers.get("etag") };
  }

  private async fetchGitHubSkills(
    source: SourceRow,
    etag: string | null,
  ): Promise<{ notModified: true; etag: string | null } | { notModified: false; items: CatalogItem[]; etag: string | null }> {
    const gh = parseGitHubRepoUrl(source.url);
    if (!gh) throw new Error("invalid_github_skills_url");
    if (!this.guards.recordSubrequest(1).allowed) throw new Error("subrequest_budget_exceeded");
    const listUrl = `https://api.github.com/repos/${gh.owner}/${gh.repo}/contents/${gh.subpath || "skills"}?ref=${gh.ref}`;
    const listRes = await this.fetcher(listUrl, { headers: githubHeaders(this.env, etag) });
    if (listRes.status === 304) return { notModified: true, etag: listRes.headers.get("etag") };
    if (!listRes.ok) throw new Error(`github_skills_http_${listRes.status}`);
    const entries = (await listRes.json()) as Array<{ name: string; type: string; path: string }>;
    const dirs = Array.isArray(entries) ? entries.filter((e) => e.type === "dir").slice(0, 16) : [];
    const loaded = await runBounded(dirs, 4, async (dir) => {
      if (!this.guards.recordSubrequest(1).allowed) return null;
      const rawUrl = `https://raw.githubusercontent.com/${gh.owner}/${gh.repo}/${gh.ref}/${dir.path}/SKILL.md`;
      const res = await this.fetcher(rawUrl, { headers: { "user-agent": "tock-agent" } });
      if (!res.ok) return null;
      const bodyMd = await res.text();
      let name = dir.name;
      let description = "";
      try {
        const fm = parseFrontmatter(bodyMd);
        if (fm.name) name = fm.name;
        if (fm.description) description = fm.description;
      } catch {
        // fallback to dir name
      }
      const slug = slugify(name);
      const item: CatalogItem = {
        id: `skill:${source.id}:${slug}`,
        slug,
        kind: "skill",
        name,
        description,
        publisher: gh.owner,
        verified: source.id.startsWith("default:"),
        official: source.id.startsWith("default:"),
        categories: ["Skills"],
        sourceId: source.id,
        sourceLabel: source.label,
        repoUrl: `https://github.com/${gh.owner}/${gh.repo}/tree/${gh.ref}/${dir.path}`,
        files: { "SKILL.md": bodyMd.slice(0, 64_000) },
      };
      return item;
    });
    return {
      notModified: false,
      items: loaded.filter((x): x is CatalogItem => x !== null),
      etag: listRes.headers.get("etag"),
    };
  }

  private async fetchManifestUrl(
    source: SourceRow,
    etag: string | null,
  ): Promise<{ notModified: true; etag: string | null } | { notModified: false; items: CatalogItem[]; etag: string | null }> {
    if (!this.guards.recordSubrequest(1).allowed) throw new Error("subrequest_budget_exceeded");
    const res = await this.fetcher(source.url, {
      headers: {
        accept: "application/json",
        "user-agent": "tock-agent",
        ...(etag ? { "if-none-match": etag } : {}),
      },
    });
    if (res.status === 304) return { notModified: true, etag: res.headers.get("etag") };
    if (!res.ok) throw new Error(`manifest_http_${res.status}`);
    const body = (await res.json()) as Record<string, unknown>;
    return {
      notModified: false,
      items: normalizeMarketplacePlugins(source, source.url, body),
      etag: res.headers.get("etag"),
    };
  }

  private mapRow(r: Record<string, SqlStorageValue>): SourceRow {
    const rawKind = String(r.kind);
    const kind: CatalogSourceKind =
      rawKind === "mcp-registry" ||
      rawKind === "github-marketplace" ||
      rawKind === "github-skills" ||
      rawKind === "manifest-url"
        ? rawKind
        : "manifest-url";
    return {
      id: String(r.id),
      kind,
      label: String(r.label),
      url: String(r.url),
      enabled: Number(r.enabled) === 1,
      etag: r.etag ? String(r.etag) : null,
      fetchedAt: r.fetched_at === null || r.fetched_at === undefined ? null : Number(r.fetched_at),
      lastError: r.last_error ? String(r.last_error) : null,
      cachedJson: r.cached_json ? String(r.cached_json) : null,
    };
  }
}
