import type { DomainRuntime } from "../platform/DomainRuntime.js";
import { parseSkill, parseSkillName } from "agents/skills";
import { newSkillId } from "@kiko/protocol";
import * as Yaml from "effect/encoding/Yaml";
import * as Result from "effect/Result";
import { sha256Hex } from "../lib/crypto.js";
import { runBounded } from "../lib/effect.js";
import {
  deleteReturningChanged,
  parseJsonStringList,
  type StoreChangeListener,
} from "../lib/sql.js";
import type { Guards } from "../runtime/Guards.js";
import type { SkillRecord } from "../types.js";

export interface ParsedSkillFrontmatter {
  readonly name?: string;
  readonly description?: string;
  readonly fields: Record<string, unknown>;
  readonly body: string;
}

const FRONTMATTER_RE = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/;
const EMPTY_FRONTMATTER_RE = /^---[ \t]*\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/;

/** Any canonical prefixed ULID (e.g. `skl_…`, `plg_…`) stored verbatim as a name. */
const PREFIXED_ID_RE = /^[a-z]+_[0-9A-HJKMNP-TV-Z]{26}$/;

function isPrefixedId(value: string): boolean {
  return PREFIXED_ID_RE.test(value);
}

function slugifySkillName(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/^-|-$/g, "");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseFrontmatter(md: string): ParsedSkillFrontmatter {
  const emptyMatch = EMPTY_FRONTMATTER_RE.exec(md);
  if (emptyMatch) {
    return { fields: {}, body: emptyMatch[1] ?? "" };
  }
  const m = FRONTMATTER_RE.exec(md);
  if (!m) return { fields: {}, body: md };
  const rawYaml = m[1] ?? "";
  const body = m[2] ?? "";
  const outcome = Yaml.parse(rawYaml);
  if (Result.isFailure(outcome)) {
    throw new Error(`invalid_skill_frontmatter:${outcome.failure.message}`);
  }
  const parsed = outcome.success;
  if (parsed === null || parsed === undefined) {
    return { fields: {}, body };
  }
  if (!isRecord(parsed)) {
    throw new Error("invalid_skill_frontmatter:expected_mapping");
  }
  const spec = parseSkill(md);
  if (spec.ok) {
    return {
      name: spec.value.name,
      description: spec.value.description,
      fields: parsed,
      body: spec.value.body,
    };
  }
  const rawName = typeof parsed.name === "string" ? parsed.name.trim() || undefined : undefined;
  const specName = rawName ? parseSkillName(rawName) : null;
  const name = specName && specName.ok ? specName.value : rawName;
  const description =
    typeof parsed.description === "string" ? parsed.description.trim() || undefined : undefined;
  return { name, description, fields: parsed, body };
}

function parseGitHubSkillTarget(
  input: string,
): { owner: string; repo: string; ref: string; path: string } | null {
  const cleaned = input
    .trim()
    .replace(/^npx\s+skills\s+add\s+/, "")
    .trim();
  const skillFlag = cleaned.match(/--skill\s+([a-zA-Z0-9_.-]+)/)?.[1];
  const urlMatch = cleaned.match(
    /github\.com\/([^/\s]+)\/([^/\s#?]+)(?:\/tree\/([^/\s]+)\/([^\s#?]+))?/,
  );
  if (urlMatch) {
    const owner = urlMatch[1]!;
    const repo = urlMatch[2]!.replace(/\.git$/, "");
    const ref = urlMatch[3] || "main";
    const path = urlMatch[4] || (skillFlag ? `skills/${skillFlag}` : "");
    return { owner, repo, ref, path: path.replace(/\/$/, "") };
  }
  const shortMatch = cleaned.match(/^([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)(?:\/([^\s]+))?/);
  if (shortMatch) {
    return {
      owner: shortMatch[1]!,
      repo: shortMatch[2]!,
      ref: "main",
      path: (shortMatch[3] || (skillFlag ? `skills/${skillFlag}` : "")).replace(/\/$/, ""),
    };
  }
  return null;
}

const SKILL_COLUMNS =
  "name, description, source, commit_sha, body_md, files_json, enabled, updated_at, channels_json";

export class SkillStore {
  private readonly sql: SqlStorage;
  private readonly guards: Guards["Service"];
  private readonly githubToken?: string;
  private onChange?: StoreChangeListener;

  constructor(
    private readonly domain: DomainRuntime,
    sql: SqlStorage,
    guards: Guards["Service"],
    githubToken?: string,
  ) {
    this.sql = sql;
    this.guards = guards;
    this.githubToken = githubToken;
  }

  setOnChange(listener: StoreChangeListener | undefined): void {
    this.onChange = listener;
  }

  private reserveUpTo(wanted: number): number {
    if (wanted <= 0) return 0;
    const status = this.domain.runSync(this.guards.recordSubrequest(0));
    const affordable = Math.max(0, Math.min(wanted, status.limit - status.used));
    if (affordable === 0) return 0;
    return this.domain.runSync(this.guards.recordSubrequest(affordable)).allowed ? affordable : 0;
  }

  list(): SkillRecord[] {
    return this.sql
      .exec(`SELECT ${SKILL_COLUMNS} FROM tock_skills ORDER BY name ASC`)
      .toArray()
      .map((r) => this.mapRow(r));
  }

  listForChannel(
    channelId?: string | null,
    allowedSkills?: readonly string[] | null,
  ): SkillRecord[] {
    const allowSet = allowedSkills ? new Set(allowedSkills) : null;
    const rows = this.sql
      .exec(`SELECT ${SKILL_COLUMNS} FROM tock_skills WHERE enabled = 1 ORDER BY name ASC`)
      .toArray()
      .map((r) => this.mapRow(r));
    return rows.filter((s) => {
      if (allowSet && !allowSet.has(s.name)) return false;
      if (s.channels && s.channels.length > 0 && (!channelId || !s.channels.includes(channelId))) {
        return false;
      }
      return true;
    });
  }

  /**
   * Look up a skill by ID or legacy name. Newly created unnamed skills are
   * keyed by their minted `skl_…` ID (stored in the unchanged `name` column);
   * named skills keep their slug, which is matched exactly first and then in
   * slugified form so legacy/UI variants (`My Skill`) still resolve.
   */
  get(nameOrId: string): SkillRecord | undefined {
    const row = this.sql
      .exec(`SELECT ${SKILL_COLUMNS} FROM tock_skills WHERE name = ?`, nameOrId)
      .toArray()[0];
    if (row) return this.mapRow(row);
    if (!isPrefixedId(nameOrId.trim())) {
      const slugified = slugifySkillName(nameOrId);
      if (slugified && slugified !== nameOrId) {
        const slugRow = this.sql
          .exec(`SELECT ${SKILL_COLUMNS} FROM tock_skills WHERE name = ?`, slugified)
          .toArray()[0];
        if (slugRow) return this.mapRow(slugRow);
      }
    }
    return undefined;
  }

  private resolveName(nameOrId: string): string | undefined {
    return this.get(nameOrId)?.name;
  }

  upsert(input: {
    name?: string;
    description?: string;
    source?: string;
    commitSha?: string | null;
    bodyMd: string;
    files?: Record<string, string>;
    enabled?: boolean;
    channels?: string[] | null;
  }): SkillRecord {
    const parsed = parseFrontmatter(input.bodyMd);
    const rawName = (input.name || parsed.name || "").trim();
    // Preserve a canonical prefixed ULID minted by the caller (e.g. plugin
    // uploads minting `newSkillId()`); slugifying it would destroy the prefix.
    // With no usable name at all, mint a fresh `skl_…` ID as the skill's key
    // instead of failing — no schema change, lookups by that ID work via get().
    const name = isPrefixedId(rawName) ? rawName : slugifySkillName(rawName) || newSkillId();
    const incomingSource = input.source ?? "manual";
    const existing = this.get(name);
    if (
      incomingSource.startsWith("plugin:") &&
      existing &&
      existing.source &&
      existing.source !== incomingSource
    ) {
      return existing;
    }
    const description = input.description ?? parsed.description ?? "";
    const channelsJson =
      input.channels === undefined
        ? null
        : input.channels === null
          ? null
          : JSON.stringify(input.channels);
    const now = Date.now();
    this.sql.exec(
      `INSERT INTO tock_skills (name, description, source, commit_sha, body_md, files_json, enabled, updated_at, channels_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(name) DO UPDATE SET
         description = excluded.description,
         source = excluded.source,
         commit_sha = excluded.commit_sha,
         body_md = excluded.body_md,
         files_json = excluded.files_json,
         enabled = excluded.enabled,
         updated_at = excluded.updated_at,
         channels_json = COALESCE(excluded.channels_json, tock_skills.channels_json)`,
      name,
      description,
      incomingSource,
      input.commitSha ?? null,
      input.bodyMd,
      JSON.stringify(input.files ?? {}),
      input.enabled === false ? 0 : 1,
      now,
      channelsJson,
    );
    this.onChange?.({ action: "upsert", id: name });
    return this.get(name)!;
  }

  update(
    nameOrId: string,
    changes: { description: string; bodyMd: string; channels?: string[] | null },
  ): SkillRecord {
    const name = this.resolveName(nameOrId);
    if (!name) throw new Error(`skill_not_found:${nameOrId}`);
    const channelsJson =
      changes.channels === undefined
        ? undefined
        : changes.channels === null
          ? null
          : JSON.stringify(changes.channels);
    if (channelsJson === undefined) {
      this.sql.exec(
        `UPDATE tock_skills SET description = ?, body_md = ?, updated_at = ? WHERE name = ?`,
        changes.description,
        changes.bodyMd,
        Date.now(),
        name,
      );
    } else {
      this.sql.exec(
        `UPDATE tock_skills SET description = ?, body_md = ?, channels_json = ?, updated_at = ? WHERE name = ?`,
        changes.description,
        changes.bodyMd,
        channelsJson,
        Date.now(),
        name,
      );
    }
    this.onChange?.({ action: "upsert", id: name });
    return this.get(name)!;
  }

  delete(nameOrId: string): boolean {
    const name = this.resolveName(nameOrId);
    if (!name) return false;
    const deleted = deleteReturningChanged(
      this.sql,
      `DELETE FROM tock_skills WHERE name = ?`,
      name,
    );
    if (deleted) this.onChange?.({ action: "delete", id: name });
    return deleted;
  }

  setEnabledBySource(source: string, enabled: boolean): number {
    const names = this.sql
      .exec<{ name: string }>(`SELECT name FROM tock_skills WHERE source = ?`, source)
      .toArray()
      .map((r) => r.name);
    if (names.length === 0) return 0;
    this.sql.exec(
      `UPDATE tock_skills SET enabled = ?, updated_at = ? WHERE source = ?`,
      enabled ? 1 : 0,
      Date.now(),
      source,
    );
    for (const name of names) {
      this.onChange?.({ action: "upsert", id: name });
    }
    return names.length;
  }

  deleteBySource(source: string): number {
    const names = this.sql
      .exec<{ name: string }>(`SELECT name FROM tock_skills WHERE source = ?`, source)
      .toArray()
      .map((r) => r.name);
    if (names.length === 0) return 0;
    this.sql.exec(`DELETE FROM tock_skills WHERE source = ?`, source);
    for (const name of names) {
      this.onChange?.({ action: "delete", id: name });
    }
    return names.length;
  }

  async importSource(source: string): Promise<SkillRecord[]> {
    const gh = parseGitHubSkillTarget(source);
    if (gh) {
      return [await this.importGitHub(gh)];
    }
    if (
      source.startsWith("https://") ||
      source.startsWith("http://localhost") ||
      source.startsWith("http://127.0.0.1")
    ) {
      return this.importWellKnownOrRaw(source);
    }
    throw new Error("unsupported_skill_source");
  }

  private async importGitHub(target: {
    owner: string;
    repo: string;
    ref: string;
    path: string;
  }): Promise<SkillRecord> {
    const check = this.domain.runSync(this.guards.recordSubrequest(2));
    if (!check.allowed) throw new Error(`subrequest_budget_exceeded_${check.limit}`);

    const token = this.githubToken?.trim();
    const headers: Record<string, string> = {
      accept: "application/vnd.github+json",
      "user-agent": "kiko-agent",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    };
    const commitRes = await fetch(
      `https://api.github.com/repos/${target.owner}/${target.repo}/commits/${target.ref}`,
      { headers },
    );
    const commitSha = commitRes.ok
      ? (((await commitRes.json()) as { sha?: string }).sha ?? target.ref)
      : target.ref;

    const skillPath = target.path ? `${target.path}/SKILL.md` : "SKILL.md";
    const rawUrl = `https://raw.githubusercontent.com/${target.owner}/${target.repo}/${commitSha}/${skillPath}`;
    const skillRes = await fetch(rawUrl, { headers: { "user-agent": "kiko-agent" } });
    if (!skillRes.ok) {
      throw new Error(`github_skill_fetch_failed_${skillRes.status}`);
    }
    const bodyMd = await skillRes.text();

    const files: Record<string, string> = {};
    if (this.domain.runSync(this.guards.recordSubrequest(1)).allowed) {
      const dirPath = target.path || "";
      const listRes = await fetch(
        `https://api.github.com/repos/${target.owner}/${target.repo}/contents/${dirPath}?ref=${commitSha}`,
        { headers },
      );
      if (listRes.ok) {
        const entries = (await listRes.json()) as Array<{
          name: string;
          type: string;
          download_url?: string;
        }>;
        if (Array.isArray(entries)) {
          const candidates = entries
            .slice(0, 6)
            .filter(
              (entry): entry is { name: string; type: string; download_url: string } =>
                entry.type === "file" && entry.name !== "SKILL.md" && Boolean(entry.download_url),
            );
          const count = this.reserveUpTo(candidates.length);
          const fetched = await runBounded(candidates.slice(0, count), 6, async (entry) => {
            const fileRes = await fetch(entry.download_url, {
              headers: { "user-agent": "kiko-agent" },
            });
            if (!fileRes.ok) return null;
            const ct = (fileRes.headers.get("content-type") ?? "").toLowerCase();
            if (
              ct &&
              !ct.startsWith("text/") &&
              !ct.includes("json") &&
              !ct.includes("yaml") &&
              !ct.includes("xml") &&
              !ct.includes("javascript")
            ) {
              return null;
            }
            const text = await fileRes.text();
            if (text.includes("\u0000")) return null;
            return { name: entry.name, text: text.slice(0, 64_000) };
          });
          for (const item of fetched) {
            if (item) files[item.name] = item.text;
          }
        }
      }
    }

    const fallbackName = target.path.split("/").pop() || target.repo;
    return this.upsert({
      name: parseFrontmatter(bodyMd).name || fallbackName,
      source: `github:${target.owner}/${target.repo}/${target.path}`,
      commitSha,
      bodyMd,
      files,
    });
  }

  private async importWellKnownOrRaw(url: string): Promise<SkillRecord[]> {
    const check = this.domain.runSync(this.guards.recordSubrequest(1));
    if (!check.allowed) throw new Error(`subrequest_budget_exceeded_${check.limit}`);
    const parsedUrl = new URL(url);
    if (parsedUrl.pathname.endsWith(".md")) {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`skill_fetch_failed_${res.status}`);
      const bodyMd = await res.text();
      return [this.upsert({ source: url, bodyMd })];
    }

    const indexUrl = `${parsedUrl.origin}/.well-known/agent-skills/index.json`;
    const idxRes = await fetch(indexUrl);
    if (!idxRes.ok) throw new Error(`well_known_skills_failed_${idxRes.status}`);
    const idx = (await idxRes.json()) as {
      skills?: Array<{
        name: string;
        description?: string;
        url?: string;
        digest?: string;
        files?: string[];
      }>;
    };

    const candidates = (idx.skills ?? []).slice(0, 5).flatMap((item) => {
      if (!item.url) return [];
      const skillUrl = new URL(item.url, parsedUrl.origin);
      if (skillUrl.origin !== parsedUrl.origin) return [];
      return [{ item, skillUrl }];
    });

    const skillBudget = this.reserveUpTo(candidates.length);
    const loaded = (
      await runBounded(candidates.slice(0, skillBudget), 6, async ({ item, skillUrl }) => {
        const r = await fetch(skillUrl.toString());
        if (!r.ok) return null;
        const bodyMd = await r.text();
        if (item.digest) {
          const expected = item.digest.replace(/^sha256:/i, "").toLowerCase();
          const actual = await sha256Hex(bodyMd);
          if (actual !== expected) {
            throw new Error(`skill_digest_mismatch:${item.name}`);
          }
        }
        return { item, skillUrl, bodyMd };
      })
    ).filter((entry): entry is NonNullable<typeof entry> => entry !== null);

    const fileRequests: Array<{ skillIndex: number; rel: string; fileUrl: string }> = [];
    for (let i = 0; i < loaded.length; i++) {
      const { item, skillUrl } = loaded[i]!;
      for (const rel of (item.files ?? []).slice(0, 5)) {
        const fileUrl = new URL(rel, skillUrl);
        if (fileUrl.origin !== parsedUrl.origin) continue;
        fileRequests.push({ skillIndex: i, rel, fileUrl: fileUrl.toString() });
      }
    }

    const filesBySkill = loaded.map((): Record<string, string> => ({}));
    const fileBudget = this.reserveUpTo(fileRequests.length);
    const fetchedFiles = await runBounded(fileRequests.slice(0, fileBudget), 6, async (req) => {
      const fr = await fetch(req.fileUrl);
      if (!fr.ok) return null;
      return {
        skillIndex: req.skillIndex,
        rel: req.rel,
        text: (await fr.text()).slice(0, 64_000),
      };
    });
    for (const file of fetchedFiles) {
      if (file) filesBySkill[file.skillIndex]![file.rel] = file.text;
    }

    return loaded.map(({ item, bodyMd }, idxPos) =>
      this.upsert({
        name: item.name,
        description: item.description,
        source: item.url,
        bodyMd,
        files: filesBySkill[idxPos],
      }),
    );
  }

  renderIndex(channelId?: string | null, allowedSkills?: readonly string[] | null): string {
    const active = this.listForChannel(channelId, allowedSkills);
    if (active.length === 0) return "";
    return active
      .map(
        (s) =>
          `- ${s.name}${s.description ? ` — ${s.description}` : ""}${s.commitSha ? ` @${s.commitSha.slice(0, 7)}` : ""}`,
      )
      .join("\n");
  }

  readFile(nameOrId: string, file?: string): string | null {
    const skill = this.get(nameOrId);
    if (!skill) return null;
    if (!file || file === "SKILL.md") return skill.bodyMd;
    const files = JSON.parse(skill.filesJson || "{}") as Record<string, string>;
    return files[file] ?? null;
  }

  private mapRow(r: Record<string, SqlStorageValue>): SkillRecord {
    return {
      name: String(r.name),
      description: String(r.description ?? ""),
      source: String(r.source ?? "manual"),
      commitSha: r.commit_sha ? String(r.commit_sha) : null,
      bodyMd: String(r.body_md),
      filesJson: String(r.files_json ?? "{}"),
      enabled: Number(r.enabled) === 1,
      updatedAt: Number(r.updated_at),
      channels: parseJsonStringList(r.channels_json),
    };
  }
}
