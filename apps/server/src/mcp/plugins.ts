import type { CatalogConnectorSpec, CatalogSkillSpec, PluginRecord } from "@tock/protocol";
import type { Env } from "../env.js";
import { runBounded } from "../lib/effect.js";
import type { ExecutionGuards } from "../lib/guards.js";
import { deleteReturningChanged, type StoreChangeListener } from "../lib/sql.js";
import { parseFrontmatter, type SkillStore } from "../memory/skills.js";
import { githubHeaders, parseGitHubRepoUrl, parseMcpJsonConnectors } from "./catalog.js";

const PLUGIN_COLUMNS =
  "slug, name, description, version, source_id, repo_url, commit_sha, manifest_json, files_json, connectors_json, skills_json, enabled, installed_at, updated_at";

const MAX_FILE_CHARS = 64_000;

interface PluginManifestShape {
  name?: string;
  description?: string;
  version?: string;
  mcpServers?: Record<string, unknown>;
}

interface GitHubContentEntry {
  name: string;
  path: string;
  type: "file" | "dir" | string;
  download_url?: string | null;
}

function normalizeSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function parseJsonSafe<T>(raw: SqlStorageValue | undefined, fallback: T): T {
  if (typeof raw !== "string" || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export class PluginStore {
  private readonly sql: SqlStorage;
  private readonly skills: SkillStore;
  private readonly guards: ExecutionGuards;
  private readonly env: Pick<Env, "GITHUB_TOKEN">;
  private readonly fetcher: typeof fetch;
  private onChange?: StoreChangeListener;

  constructor(
    sql: SqlStorage,
    skills: SkillStore,
    guards: ExecutionGuards,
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

  private async fetchText(url: string, headers: Record<string, string>): Promise<string | null> {
    if (!this.guards.recordSubrequest(1).allowed) {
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

  get(slug: string): PluginRecord | undefined {
    const row = this.sql
      .exec(`SELECT ${PLUGIN_COLUMNS} FROM tock_plugins WHERE slug = ?`, slug)
      .toArray()[0];
    return row ? this.mapRow(row) : undefined;
  }

  async install(input: {
    slug: string;
    repoUrl: string;
    sourceId?: string | null;
    preserveEnabled?: boolean;
    preserveInstalledAt?: number;
  }): Promise<PluginRecord> {
    const slug = normalizeSlug(input.slug);
    if (!slug) throw new Error("plugin_slug_required");

    const gh = parseGitHubRepoUrl(input.repoUrl);
    if (!gh) {
      throw new Error("unsupported_plugin_repo_url");
    }

    const headers = githubHeaders(this.env);
    let commitSha: string | null = gh.ref;
    let commitFetched = false;
    if (!this.guards.recordSubrequest(1).allowed) {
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
    const rawBase = `https://raw.githubusercontent.com/${gh.owner}/${gh.repo}/${commitSha}/${basePrefix}`;
    const rawHeaders = { "user-agent": "tock-agent" };

    const files: Record<string, string> = {};
    let manifest: PluginManifestShape = {};
    let manifestFetched = false;

    for (const candidate of [".claude-plugin/plugin.json", ".yuki-plugin/plugin.json", "plugin.json"]) {
      const text = await this.fetchText(`${rawBase}${candidate}`, rawHeaders);
      if (text) {
        files[candidate] = text;
        manifestFetched = true;
        try {
          manifest = JSON.parse(text) as PluginManifestShape;
        } catch {
          manifest = {};
        }
        break;
      }
    }

    const [mcpJsonText, connectorsMd, readmeMd] = await Promise.all([
      this.fetchText(`${rawBase}.mcp.json`, rawHeaders),
      this.fetchText(`${rawBase}CONNECTORS.md`, rawHeaders),
      this.fetchText(`${rawBase}README.md`, rawHeaders),
    ]);
    if (mcpJsonText) files[".mcp.json"] = mcpJsonText;
    if (connectorsMd) files["CONNECTORS.md"] = connectorsMd;
    if (readmeMd) files["README.md"] = readmeMd;
    const connectorsFetched = Boolean(mcpJsonText || connectorsMd);

    const connectors: CatalogConnectorSpec[] = [
      ...parseMcpJsonConnectors(mcpJsonText),
      ...(manifest.mcpServers ? parseMcpJsonConnectors({ mcpServers: manifest.mcpServers }) : []),
    ];
    const dedupedConnectors = connectors.filter(
      (c, i, arr) => arr.findIndex((x) => x.name === c.name && x.url === c.url) === i,
    );

    const pluginSkills: CatalogSkillSpec[] = [];
    const skillsDirPath = `${basePrefix}skills`;
    if (!this.guards.recordSubrequest(1).allowed) {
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
        if (dirs.length > 0 && !this.guards.recordSubrequest(dirs.length).allowed) {
          throw new Error("subrequest_budget_exceeded");
        }
        const loaded = await runBounded(dirs, 4, async (dir) => {
          const relPath = `skills/${dir.name}/SKILL.md`;
          const res = await this.fetcher(`${rawBase}${relPath}`, { headers: rawHeaders });
          if (res.status === 404) return null;
          if (!res.ok) throw new Error(`plugin_skill_http_${res.status}`);
          const bodyMd = (await res.text()).slice(0, MAX_FILE_CHARS);
          if (bodyMd.includes("\u0000")) return null;
          let parsedName = dir.name;
          let parsedDesc = "";
          try {
            const fm = parseFrontmatter(bodyMd);
            if (fm.name) parsedName = fm.name;
            if (fm.description) parsedDesc = fm.description;
          } catch {
            // keep directory fallback
          }
          return { name: parsedName, description: parsedDesc, path: relPath, bodyMd };
        });
        for (const item of loaded) {
          if (!item) continue;
          files[item.path] = item.bodyMd;
          pluginSkills.push({
            name: item.name,
            description: item.description,
            path: item.path,
            bodyMd: item.bodyMd,
          });
        }
      }
    }

    if (!commitFetched && !manifestFetched && !connectorsFetched) {
      throw new Error(`plugin_fetch_empty:${slug}`);
    }

    const now = Date.now();
    const existing = this.get(slug);
    const enabled = input.preserveEnabled !== undefined ? input.preserveEnabled : (existing?.enabled ?? true);
    const installedAt = input.preserveInstalledAt ?? existing?.installedAt ?? now;
    const name = manifest.name?.trim() || slug;
    const description = manifest.description?.trim() || "";
    const version = manifest.version?.trim() || "0.0.0";

    this.sql.exec(
      `INSERT INTO tock_plugins
        (slug, name, description, version, source_id, repo_url, commit_sha, manifest_json, files_json, connectors_json, skills_json, enabled, installed_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(slug) DO UPDATE SET
         name = excluded.name,
         description = excluded.description,
         version = excluded.version,
         source_id = excluded.source_id,
         repo_url = excluded.repo_url,
         commit_sha = excluded.commit_sha,
         manifest_json = excluded.manifest_json,
         files_json = excluded.files_json,
         connectors_json = excluded.connectors_json,
         skills_json = excluded.skills_json,
         enabled = excluded.enabled,
         updated_at = excluded.updated_at`,
      slug,
      name,
      description,
      version,
      input.sourceId ?? existing?.sourceId ?? null,
      input.repoUrl.trim(),
      commitSha,
      JSON.stringify(manifest),
      JSON.stringify(files),
      JSON.stringify(dedupedConnectors),
      JSON.stringify(pluginSkills.map(({ bodyMd: _body, ...meta }) => meta)),
      enabled ? 1 : 0,
      installedAt,
      now,
    );

    const pluginSource = `plugin:${slug}`;
    const prevOwned = this.skills
      .list()
      .filter((s) => s.source === pluginSource)
      .map((s) => s.name);
    const syncedNames = new Set<string>();
    for (const sk of pluginSkills) {
      if (!sk.bodyMd) continue;
      const saved = this.skills.upsert({
        name: sk.name,
        description: sk.description,
        source: pluginSource,
        commitSha,
        bodyMd: sk.bodyMd,
        files: sk.files ?? {},
        enabled,
      });
      if (saved.source === pluginSource) {
        syncedNames.add(saved.name);
      }
    }
    for (const oldName of prevOwned) {
      if (!syncedNames.has(oldName)) {
        this.skills.delete(oldName);
      }
    }

    this.onChange?.({ action: "upsert", id: slug });
    return this.get(slug)!;
  }

  toggle(slug: string, enabled: boolean): PluginRecord {
    const existing = this.get(slug);
    if (!existing) throw new Error(`plugin_not_found:${slug}`);
    this.sql.exec(
      `UPDATE tock_plugins SET enabled = ?, updated_at = ? WHERE slug = ?`,
      enabled ? 1 : 0,
      Date.now(),
      slug,
    );
    this.skills.setEnabledBySource(`plugin:${slug}`, enabled);
    this.onChange?.({ action: "upsert", id: slug });
    return this.get(slug)!;
  }

  uninstall(slug: string): boolean {
    const deleted = deleteReturningChanged(this.sql, `DELETE FROM tock_plugins WHERE slug = ?`, slug);
    this.skills.deleteBySource(`plugin:${slug}`);
    if (deleted) this.onChange?.({ action: "delete", id: slug });
    return deleted;
  }

  async refresh(slug: string): Promise<PluginRecord> {
    const existing = this.get(slug);
    if (!existing) throw new Error(`plugin_not_found:${slug}`);
    return this.install({
      slug: existing.slug,
      repoUrl: existing.repoUrl,
      sourceId: existing.sourceId,
      preserveEnabled: existing.enabled,
      preserveInstalledAt: existing.installedAt,
    });
  }

  private mapRow(r: Record<string, SqlStorageValue>): PluginRecord {
    return {
      slug: String(r.slug),
      name: String(r.name),
      description: String(r.description ?? ""),
      version: String(r.version ?? "0.0.0"),
      sourceId: r.source_id ? String(r.source_id) : null,
      repoUrl: String(r.repo_url),
      commitSha: r.commit_sha ? String(r.commit_sha) : null,
      files: parseJsonSafe<Record<string, string>>(r.files_json, {}),
      connectors: parseJsonSafe<CatalogConnectorSpec[]>(r.connectors_json, []),
      skills: parseJsonSafe<CatalogSkillSpec[]>(r.skills_json, []),
      enabled: Number(r.enabled) === 1,
      installedAt: Number(r.installed_at),
      updatedAt: Number(r.updated_at),
    };
  }
}
