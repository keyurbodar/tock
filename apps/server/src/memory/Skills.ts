import * as Layer from "effect/Layer";
import * as Effect from "effect/Effect";
import * as Context from "effect/Context";
import * as Clock from "effect/Clock";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import { DoEnv } from "../platform/DoEnv.js";
import { DoStorage } from "../platform/DoStorage.js";
import { DomainEvents } from "../platform/DomainEvents.js";
import { decodeJsonOr, encodeJson } from "../platform/Json.js";
import { parseSkill, parseSkillName } from "agents/skills";
import { newSkillId } from "@kiko/protocol";
import * as Yaml from "effect/encoding/Yaml";
import * as Result from "effect/Result";
import { sha256Hex } from "../lib/crypto.js";
import { deleteReturningChanged, parseJsonStringList } from "../lib/sql.js";
import { Guards, SubrequestBudgetError } from "../runtime/Guards.js";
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

const USER_AGENT: Record<string, string> = { "user-agent": "kiko-agent" };

const isTextContentType = (contentType: string): boolean => {
  const ct = contentType.toLowerCase();
  return (
    !ct ||
    ct.startsWith("text/") ||
    ct.includes("json") ||
    ct.includes("yaml") ||
    ct.includes("xml") ||
    ct.includes("javascript")
  );
};

const decodeFiles = decodeJsonOr(Schema.Record(Schema.String, Schema.String), {});
const decodeCommit = decodeJsonOr(
  Schema.NullOr(Schema.Struct({ sha: Schema.optional(Schema.String) })),
  null,
);
const decodeContents = decodeJsonOr(
  Schema.Array(
    Schema.Struct({
      name: Schema.String,
      type: Schema.String,
      download_url: Schema.optional(Schema.NullOr(Schema.String)),
    }),
  ),
  [],
);
const decodeWellKnownIndex = decodeJsonOr(
  Schema.NullOr(
    Schema.Struct({
      skills: Schema.optional(
        Schema.Array(
          Schema.Struct({
            name: Schema.String,
            description: Schema.optional(Schema.String),
            url: Schema.optional(Schema.String),
            digest: Schema.optional(Schema.String),
            files: Schema.optional(Schema.Array(Schema.String)),
          }),
        ),
      ),
    }),
  ),
  null,
);

/** A skill source could not be imported; the message is the code tools and the UI already show. */
export class SkillImportFailed extends Schema.TaggedError<SkillImportFailed>()(
  "SkillImportFailed",
  {
    reason: Schema.Literals([
      "unsupported_source",
      "unreachable",
      "github_fetch",
      "skill_fetch",
      "well_known",
      "digest_mismatch",
    ]),
    status: Schema.Number,
    detail: Schema.String,
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "unsupported_source":
        return "unsupported_skill_source";
      case "unreachable":
        return `skill_fetch_unreachable:${this.detail}`;
      case "github_fetch":
        return `github_skill_fetch_failed_${this.status}`;
      case "skill_fetch":
        return `skill_fetch_failed_${this.status}`;
      case "well_known":
        return `well_known_skills_failed_${this.status}`;
      case "digest_mismatch":
        return `skill_digest_mismatch:${this.detail}`;
    }
  }
}

const SKILL_COLUMNS =
  "name, description, source, commit_sha, body_md, files_json, enabled, updated_at, channels_json";

export class Skills extends Context.Service<
  Skills,
  {
    readonly list: () => Effect.Effect<SkillRecord[]>;
    readonly listForChannel: (
      channelId?: string | null,
      allowedSkills?: readonly string[] | null,
    ) => Effect.Effect<SkillRecord[]>;
    /**
     * Look up a skill by ID or legacy name. Newly created unnamed skills are
     * keyed by their minted `skl_…` ID (stored in the unchanged `name` column);
     * named skills keep their slug, which is matched exactly first and then in
     * slugified form so legacy/UI variants (`My Skill`) still resolve.
     */
    readonly get: (nameOrId: string) => Effect.Effect<SkillRecord | undefined>;
    readonly upsert: (input: {
      name?: string;
      description?: string;
      source?: string;
      commitSha?: string | null;
      bodyMd: string;
      files?: Record<string, string>;
      enabled?: boolean;
      channels?: string[] | null;
    }) => Effect.Effect<SkillRecord>;
    readonly update: (
      nameOrId: string,
      changes: { description: string; bodyMd: string; channels?: string[] | null },
    ) => Effect.Effect<SkillRecord>;
    readonly delete: (nameOrId: string) => Effect.Effect<boolean>;
    readonly setEnabledBySource: (source: string, enabled: boolean) => Effect.Effect<number>;
    readonly deleteBySource: (source: string) => Effect.Effect<number>;
    readonly importSource: (
      source: string,
    ) => Effect.Effect<SkillRecord[], SkillImportFailed | SubrequestBudgetError>;
    readonly renderIndex: (
      channelId?: string | null,
      allowedSkills?: readonly string[] | null,
    ) => Effect.Effect<string>;
    readonly readFile: (nameOrId: string, file?: string) => Effect.Effect<string | null>;
  }
>()("@kiko/server/memory/Skills") {}

const make = Effect.gen(function* () {
  const { sql } = yield* DoStorage;
  const guards = yield* Guards;
  const events = yield* DomainEvents;
  const env = yield* DoEnv;
  const http = yield* HttpClient.HttpClient;
  const githubToken = env.GITHUB_TOKEN;
  /** Reserves up to `wanted` subrequests from the slice budget; returns how many were granted. */
  const reserveUpTo = Effect.fnUntraced(function* (wanted: number) {
    if (wanted <= 0) return 0;
    const status = yield* guards.recordSubrequest(0);
    const affordable = Math.max(0, Math.min(wanted, status.limit - status.used));
    if (affordable === 0) return 0;
    return (yield* guards.recordSubrequest(affordable)).allowed ? affordable : 0;
  });

  const list = Effect.fn("Skills.list")(() =>
    Effect.sync((): SkillRecord[] => {
      return sql
        .exec(`SELECT ${SKILL_COLUMNS} FROM tock_skills ORDER BY name ASC`)
        .toArray()
        .map((r) => mapRow(r));
    }),
  );

  const listForChannel = Effect.fn("Skills.listForChannel")(
    (channelId?: string | null, allowedSkills?: readonly string[] | null) =>
      Effect.sync((): SkillRecord[] => {
        const allowSet = allowedSkills ? new Set(allowedSkills) : null;
        const rows = sql
          .exec(`SELECT ${SKILL_COLUMNS} FROM tock_skills WHERE enabled = 1 ORDER BY name ASC`)
          .toArray()
          .map((r) => mapRow(r));
        return rows.filter((s) => {
          if (allowSet && !allowSet.has(s.name)) return false;
          if (
            s.channels &&
            s.channels.length > 0 &&
            (!channelId || !s.channels.includes(channelId))
          ) {
            return false;
          }
          return true;
        });
      }),
  );

  /**
   * Look up a skill by ID or legacy name. Newly created unnamed skills are
   * keyed by their minted `skl_…` ID (stored in the unchanged `name` column);
   * named skills keep their slug, which is matched exactly first and then in
   * slugified form so legacy/UI variants (`My Skill`) still resolve.
   */

  function lookup(nameOrId: string): SkillRecord | undefined {
    const row = sql
      .exec(`SELECT ${SKILL_COLUMNS} FROM tock_skills WHERE name = ?`, nameOrId)
      .toArray()[0];
    if (row) return mapRow(row);
    if (!isPrefixedId(nameOrId.trim())) {
      const slugified = slugifySkillName(nameOrId);
      if (slugified && slugified !== nameOrId) {
        const slugRow = sql
          .exec(`SELECT ${SKILL_COLUMNS} FROM tock_skills WHERE name = ?`, slugified)
          .toArray()[0];
        if (slugRow) return mapRow(slugRow);
      }
    }
    return undefined;
  }

  const get = Effect.fn("Skills.get")((nameOrId: string) => Effect.sync(() => lookup(nameOrId)));

  function resolveName(nameOrId: string): string | undefined {
    return lookup(nameOrId)?.name;
  }

  const upsert = Effect.fn("Skills.upsert")(function* (input: {
    name?: string;
    description?: string;
    source?: string;
    commitSha?: string | null;
    bodyMd: string;
    files?: Record<string, string>;
    enabled?: boolean;
    channels?: string[] | null;
  }): Effect.fn.Return<SkillRecord> {
    const parsed = parseFrontmatter(input.bodyMd);
    const rawName = (input.name || parsed.name || "").trim();
    // Preserve a canonical prefixed ULID minted by the caller (e.g. plugin
    // uploads minting `newSkillId()`); slugifying it would destroy the prefix.
    // With no usable name at all, mint a fresh `skl_…` ID as the skill's key
    // instead of failing — no schema change, lookups by that ID work via get().
    const name = isPrefixedId(rawName) ? rawName : slugifySkillName(rawName) || newSkillId();
    const incomingSource = input.source ?? "manual";
    const existing = yield* get(name);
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
          : yield* encodeJson(input.channels);
    const now = yield* Clock.currentTimeMillis;
    sql.exec(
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
      yield* encodeJson(input.files ?? {}),
      input.enabled === false ? 0 : 1,
      now,
      channelsJson,
    );
    yield* events.changed("skills", { action: "upsert", id: name });
    return (yield* get(name))!;
  });

  const update = Effect.fn("Skills.update")(function* (
    nameOrId: string,
    changes: { description: string; bodyMd: string; channels?: string[] | null },
  ): Effect.fn.Return<SkillRecord> {
    const name = resolveName(nameOrId);
    if (!name) throw new Error(`skill_not_found:${nameOrId}`);
    const channelsJson =
      changes.channels === undefined
        ? undefined
        : changes.channels === null
          ? null
          : yield* encodeJson(changes.channels);
    if (channelsJson === undefined) {
      sql.exec(
        `UPDATE tock_skills SET description = ?, body_md = ?, updated_at = ? WHERE name = ?`,
        changes.description,
        changes.bodyMd,
        yield* Clock.currentTimeMillis,
        name,
      );
    } else {
      sql.exec(
        `UPDATE tock_skills SET description = ?, body_md = ?, channels_json = ?, updated_at = ? WHERE name = ?`,
        changes.description,
        changes.bodyMd,
        channelsJson,
        yield* Clock.currentTimeMillis,
        name,
      );
    }
    yield* events.changed("skills", { action: "upsert", id: name });
    return (yield* get(name))!;
  });

  const delete_ = Effect.fn("Skills.delete")(function* (
    nameOrId: string,
  ): Effect.fn.Return<boolean> {
    const name = resolveName(nameOrId);
    if (!name) return false;
    const deleted = deleteReturningChanged(sql, `DELETE FROM tock_skills WHERE name = ?`, name);
    if (deleted) yield* events.changed("skills", { action: "delete", id: name });
    return deleted;
  });

  const setEnabledBySource = Effect.fn("Skills.setEnabledBySource")(function* (
    source: string,
    enabled: boolean,
  ): Effect.fn.Return<number> {
    const names = sql
      .exec<{ name: string }>(`SELECT name FROM tock_skills WHERE source = ?`, source)
      .toArray()
      .map((r) => r.name);
    if (names.length === 0) return 0;
    sql.exec(
      `UPDATE tock_skills SET enabled = ?, updated_at = ? WHERE source = ?`,
      enabled ? 1 : 0,
      yield* Clock.currentTimeMillis,
      source,
    );
    for (const name of names) {
      yield* events.changed("skills", { action: "upsert", id: name });
    }
    return names.length;
  });

  const deleteBySource = Effect.fn("Skills.deleteBySource")(function* (
    source: string,
  ): Effect.fn.Return<number> {
    const names = sql
      .exec<{ name: string }>(`SELECT name FROM tock_skills WHERE source = ?`, source)
      .toArray()
      .map((r) => r.name);
    if (names.length === 0) return 0;
    sql.exec(`DELETE FROM tock_skills WHERE source = ?`, source);
    for (const name of names) {
      yield* events.changed("skills", { action: "delete", id: name });
    }
    return names.length;
  });

  const importSource = Effect.fn("Skills.importSource")(function* (source: string) {
    const gh = parseGitHubSkillTarget(source);
    if (gh) return [yield* importGitHub(gh)];
    if (
      source.startsWith("https://") ||
      source.startsWith("http://localhost") ||
      source.startsWith("http://127.0.0.1")
    ) {
      return yield* importWellKnownOrRaw(source);
    }
    return yield* new SkillImportFailed({ reason: "unsupported_source", status: 0, detail: "" });
  });

  /** GET `url` as text; a non-2xx answer is `null` so the caller decides whether it is fatal. */
  const fetchText = Effect.fn("Skills.fetchText")(
    function* (url: string, headers: Record<string, string> = USER_AGENT) {
      const res = yield* http.get(url, { headers });
      if (res.status < 200 || res.status >= 300)
        return { status: res.status, text: null, contentType: "" };
      const text = yield* res.text;
      return { status: res.status, text, contentType: res.headers["content-type"] ?? "" } as {
        readonly status: number;
        readonly text: string | null;
        readonly contentType: string;
      };
    },
    Effect.mapError(
      (cause) =>
        new SkillImportFailed({
          reason: "unreachable",
          status: 0,
          detail: cause.message.slice(0, 200),
        }),
    ),
  );

  const importGitHub = Effect.fnUntraced(function* (target: {
    owner: string;
    repo: string;
    ref: string;
    path: string;
  }) {
    const check = yield* guards.recordSubrequest(2);
    if (!check.allowed) return yield* new SubrequestBudgetError({ limit: check.limit });
    const token = githubToken?.trim();
    const apiHeaders: Record<string, string> = {
      accept: "application/vnd.github+json",
      ...USER_AGENT,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    };
    const commit = yield* fetchText(
      `https://api.github.com/repos/${target.owner}/${target.repo}/commits/${target.ref}`,
      apiHeaders,
    );
    const commitSha =
      (commit.text === null ? undefined : decodeCommit(commit.text)?.sha) ?? target.ref;

    const skillPath = target.path ? `${target.path}/SKILL.md` : "SKILL.md";
    const skill = yield* fetchText(
      `https://raw.githubusercontent.com/${target.owner}/${target.repo}/${commitSha}/${skillPath}`,
    );
    if (skill.text === null)
      return yield* new SkillImportFailed({
        reason: "github_fetch",
        status: skill.status,
        detail: "",
      });
    const bodyMd = skill.text;

    const files: Record<string, string> = {};
    if ((yield* guards.recordSubrequest(1)).allowed) {
      const listing = yield* fetchText(
        `https://api.github.com/repos/${target.owner}/${target.repo}/contents/${target.path || ""}?ref=${commitSha}`,
        apiHeaders,
      );
      const candidates = (listing.text === null ? [] : decodeContents(listing.text))
        .slice(0, 6)
        .filter(
          (entry) =>
            entry.type === "file" && entry.name !== "SKILL.md" && Boolean(entry.download_url),
        );
      const count = yield* reserveUpTo(candidates.length);
      const fetched = yield* Effect.forEach(
        candidates.slice(0, count),
        (entry) =>
          fetchText(entry.download_url!).pipe(
            Effect.map((file) =>
              file.text === null ||
              !isTextContentType(file.contentType) ||
              file.text.includes("\u0000")
                ? null
                : { name: entry.name, text: file.text.slice(0, 64_000) },
            ),
          ),
        { concurrency: 6 },
      );
      for (const item of fetched) if (item) files[item.name] = item.text;
    }

    const fallbackName = target.path.split("/").pop() || target.repo;
    return yield* upsert({
      name: parseFrontmatter(bodyMd).name || fallbackName,
      source: `github:${target.owner}/${target.repo}/${target.path}`,
      commitSha,
      bodyMd,
      files,
    });
  });

  const importWellKnownOrRaw = Effect.fnUntraced(function* (url: string) {
    const check = yield* guards.recordSubrequest(1);
    if (!check.allowed) return yield* new SubrequestBudgetError({ limit: check.limit });
    const parsedUrl = new URL(url);
    if (parsedUrl.pathname.endsWith(".md")) {
      const raw = yield* fetchText(url, {});
      if (raw.text === null)
        return yield* new SkillImportFailed({
          reason: "skill_fetch",
          status: raw.status,
          detail: "",
        });
      const bodyMd = raw.text;
      return [yield* upsert({ source: url, bodyMd })];
    }

    const index = yield* fetchText(`${parsedUrl.origin}/.well-known/agent-skills/index.json`, {});
    if (index.text === null) {
      return yield* new SkillImportFailed({
        reason: "well_known",
        status: index.status,
        detail: "",
      });
    }
    const candidates = (decodeWellKnownIndex(index.text)?.skills ?? [])
      .slice(0, 5)
      .flatMap((item) => {
        if (!item.url) return [];
        const skillUrl = new URL(item.url, parsedUrl.origin);
        return skillUrl.origin === parsedUrl.origin ? [{ item, skillUrl }] : [];
      });

    const skillBudget = yield* reserveUpTo(candidates.length);
    const loaded = (yield* Effect.forEach(
      candidates.slice(0, skillBudget),
      ({ item, skillUrl }) =>
        Effect.gen(function* () {
          const r = yield* fetchText(skillUrl.toString(), {});
          if (r.text === null) return null;
          if (item.digest) {
            const expected = item.digest.replace(/^sha256:/i, "").toLowerCase();
            const actual = yield* Effect.promise(() => sha256Hex(r.text!));
            if (actual !== expected) {
              return yield* new SkillImportFailed({
                reason: "digest_mismatch",
                status: 0,
                detail: item.name,
              });
            }
          }
          return { item, skillUrl, bodyMd: r.text };
        }),
      { concurrency: 6 },
    )).filter((entry) => entry !== null);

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
    const fileBudget = yield* reserveUpTo(fileRequests.length);
    const fetchedFiles = yield* Effect.forEach(
      fileRequests.slice(0, fileBudget),
      (req) =>
        fetchText(req.fileUrl, {}).pipe(
          Effect.map((file) =>
            file.text === null
              ? null
              : { skillIndex: req.skillIndex, rel: req.rel, text: file.text.slice(0, 64_000) },
          ),
        ),
      { concurrency: 6 },
    );
    for (const file of fetchedFiles) if (file) filesBySkill[file.skillIndex]![file.rel] = file.text;

    return yield* Effect.forEach(loaded, ({ item, bodyMd }, idxPos) =>
      upsert({
        name: item.name,
        description: item.description,
        source: item.url,
        bodyMd,
        files: filesBySkill[idxPos],
      }),
    );
  });

  const renderIndex = Effect.fn("Skills.renderIndex")(function* (
    channelId?: string | null,
    allowedSkills?: readonly string[] | null,
  ): Effect.fn.Return<string> {
    const active = yield* listForChannel(channelId, allowedSkills);
    if (active.length === 0) return "";
    return active
      .map(
        (s) =>
          `- ${s.name}${s.description ? ` — ${s.description}` : ""}${s.commitSha ? ` @${s.commitSha.slice(0, 7)}` : ""}`,
      )
      .join("\n");
  });

  const readFile = Effect.fn("Skills.readFile")(function* (
    nameOrId: string,
    file?: string,
  ): Effect.fn.Return<string | null> {
    const skill = yield* get(nameOrId);
    if (!skill) return null;
    if (!file || file === "SKILL.md") return skill.bodyMd;
    const files = decodeFiles(skill.filesJson || "{}");
    return files[file] ?? null;
  });

  function mapRow(r: Record<string, SqlStorageValue>): SkillRecord {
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

  return Skills.of({
    list,
    listForChannel,
    get,
    upsert,
    update,
    delete: delete_,
    setEnabledBySource,
    deleteBySource,
    importSource,
    renderIndex,
    readFile,
  });
});

export const layer = Layer.effect(Skills, make);
