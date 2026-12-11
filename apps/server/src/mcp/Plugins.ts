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
import { fetchRemoteBundle, PluginFetchFailed } from "./plugin-remote.js";
import {
  decodeBase64,
  encodeGitHubPath,
  extractAuthor,
  extractCategories,
  fileStem,
  findEnabledPluginAgentInSql,
  HOOKS_CANDIDATES,
  isAgentMdPath,
  isCommandMdPath,
  isPluginId,
  isSkillMdPath,
  MANIFEST_CANDIDATES,
  MAX_FILE_CHARS,
  MAX_LAZY_CACHE_BYTES,
  MAX_UNPACKED_ENTRY_BYTES,
  MAX_UNPACKED_TOTAL_BYTES,
  normalizePluginFilePath,
  normalizeSlug,
  parseAgentEntry,
  parseCommandEntry,
  parseHooksJson,
  parseJsonSafe,
  parseSkillEntry,
  PLUGIN_COLUMNS,
  type PluginAgentMatch,
  type PluginManifestShape,
  type PluginUploadResult,
  rawGitHubHeaders,
  REMOTE_INSPECT_TTL_MS,
  type RemotePluginInspection,
  resolvePluginSlug,
  skillFallbackName,
  stripCommonTopFolder,
} from "./plugin-bundle.js";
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
import { unzipFiltered } from "../files/zip.js";
import type { InvalidBackupError } from "../lib/effect.js";
import { Guards, SubrequestBudgetError } from "../runtime/Guards.js";
import { deleteReturningChanged } from "../lib/sql.js";
import { parseFrontmatter, Skills } from "../memory/Skills.js";
import { parseGitHubRepoUrl, parseMcpJsonConnectors } from "./catalog-shared.js";

const safeFrontmatter = (text: string) => {
  try {
    return parseFrontmatter(text);
  } catch {
    return null;
  }
};

const decodeManifest = decodeJsonOr(Schema.Record(Schema.String, Schema.Unknown), {});

/** A plugin request named nothing usable, or a plugin, file or archive that is not there. */
export class PluginInvalid extends Schema.TaggedError<PluginInvalid>()("PluginInvalid", {
  code: Schema.Literals([
    "plugin_slug_required",
    "unsupported_plugin_repo_url",
    "upload_filename_required",
    "invalid_markdown_upload",
    "unsupported_upload_format",
    "archive_missing_plugin_or_skill_manifest",
    "plugin_not_found",
    "plugin_file_not_found",
    "plugin_file_binary",
  ]),
  subject: Schema.String,
}) {
  override get message(): string {
    return this.subject ? `${this.code}:${this.subject}` : this.code;
  }
}

export type PluginFailure =
  | PluginInvalid
  | PluginFetchFailed
  | SubrequestBudgetError
  | InvalidBackupError;

export class Plugins extends Context.Service<
  Plugins,
  {
    readonly list: () => Effect.Effect<PluginRecord[]>;
    /**
     * Look up a plugin by ID or legacy slug/name. Plugins installed without a
     * usable slug are keyed by their minted `plg_…` ID (stored in the unchanged
     * `slug` column), so an exact slug match covers the ID case; legacy slugs
     * are then tried in normalized form, then by (case-insensitive) name.
     */
    readonly get: (slugOrIdOrName: string) => Effect.Effect<PluginRecord | undefined>;
    readonly findEnabledAgent: (nameOrSlug: string) => Effect.Effect<PluginAgentMatch | undefined>;
    readonly inspectRemote: (input: {
      slug: string;
      repoUrl: string;
    }) => Effect.Effect<RemotePluginInspection, PluginFailure>;
    readonly readRemoteFile: (
      repoUrl: string,
      rawPath: string,
    ) => Effect.Effect<{ path: string; content: string }, PluginFailure>;
    readonly install: (input: {
      slug: string;
      repoUrl: string;
      sourceId?: string | null;
      preserveEnabled?: boolean;
      preserveInstalledAt?: number;
    }) => Effect.Effect<PluginRecord, PluginFailure>;
    readonly readFile: (
      slugOrIdOrName: string,
      rawPath: string,
    ) => Effect.Effect<{ path: string; content: string }, PluginFailure>;
    readonly uploadArchive: (
      filename: string,
      contentBase64: string,
    ) => Effect.Effect<PluginUploadResult, PluginFailure>;
    readonly toggle: (
      slugOrIdOrName: string,
      enabled: boolean,
    ) => Effect.Effect<PluginRecord, PluginInvalid>;
    readonly uninstall: (slugOrIdOrName: string) => Effect.Effect<boolean>;
    readonly uninstallBySource: (sourceId: string) => Effect.Effect<number>;
    readonly refresh: (slugOrIdOrName: string) => Effect.Effect<PluginRecord, PluginFailure>;
  }
>()("@kiko/server/mcp/Plugins") {}

const make = Effect.gen(function* () {
  const { sql } = yield* DoStorage;
  const skills = yield* Skills;
  const guards = yield* Guards;
  const events = yield* DomainEvents;
  const env = yield* DoEnv;
  const http = yield* HttpClient.HttpClient;
  /** One raw text file from GitHub, within the slice's subrequest budget. */
  const fetchRawFile = Effect.fnUntraced(function* (
    rawUrl: string,
    path: string,
    headers: Record<string, string>,
  ) {
    const check = yield* guards.recordSubrequest(1);
    if (!check.allowed) return yield* new SubrequestBudgetError({ limit: check.limit });
    const res = yield* http
      .get(rawUrl, { headers })
      .pipe(
        Effect.mapError(
          () => new PluginFetchFailed({ reason: "unreachable", step: "fetch", status: 0 }),
        ),
      );
    if (res.status === 404)
      return yield* new PluginInvalid({ code: "plugin_file_not_found", subject: path });
    if (res.status < 200 || res.status >= 300) {
      return yield* new PluginFetchFailed({ reason: "http", step: "fetch", status: res.status });
    }
    const content = yield* res.text.pipe(
      Effect.mapError(
        () => new PluginFetchFailed({ reason: "unreachable", step: "fetch", status: res.status }),
      ),
    );
    if (content.includes("\u0000"))
      return yield* new PluginInvalid({ code: "plugin_file_binary", subject: path });
    return content;
  });
  const remoteInspectCache = new Map<string, { at: number; data: RemotePluginInspection }>();

  const list = Effect.fn("Plugins.list")(() =>
    Effect.sync((): PluginRecord[] => {
      return sql
        .exec(`SELECT ${PLUGIN_COLUMNS} FROM tock_plugins ORDER BY updated_at DESC`)
        .toArray()
        .map((r) => mapRow(r));
    }),
  );

  function getByExactSlug(slug: string): PluginRecord | undefined {
    const row = sql
      .exec(`SELECT ${PLUGIN_COLUMNS} FROM tock_plugins WHERE slug = ?`, slug)
      .toArray()[0];
    return row ? mapRow(row) : undefined;
  }

  /**
   * Look up a plugin by ID or legacy slug/name. Plugins installed without a
   * usable slug are keyed by their minted `plg_…` ID (stored in the unchanged
   * `slug` column), so an exact slug match covers the ID case; legacy slugs
   * are then tried in normalized form, then by (case-insensitive) name.
   */

  const get = Effect.fn("Plugins.get")((slugOrIdOrName: string) =>
    Effect.sync((): PluginRecord | undefined => {
      const exact = getByExactSlug(slugOrIdOrName);
      if (exact) return exact;

      const trimmed = slugOrIdOrName.trim();
      if (!isPluginId(trimmed)) {
        const normalized = normalizeSlug(trimmed);
        if (normalized && normalized !== slugOrIdOrName) {
          const bySlug = getByExactSlug(normalized);
          if (bySlug) return bySlug;
        }
        const byName = sql
          .exec(`SELECT ${PLUGIN_COLUMNS} FROM tock_plugins WHERE LOWER(name) = LOWER(?)`, trimmed)
          .toArray()[0];
        if (byName) return mapRow(byName);
      }
      return undefined;
    }),
  );

  const findEnabledAgent = Effect.fn("Plugins.findEnabledAgent")((nameOrSlug: string) =>
    Effect.sync((): PluginAgentMatch | undefined => {
      return findEnabledPluginAgentInSql(sql, nameOrSlug);
    }),
  );

  const inspectRemote = Effect.fn("Plugins.inspectRemote")(function* (input: {
    slug: string;
    repoUrl: string;
  }) {
    const slug = resolvePluginSlug(input.slug);
    if (!slug) return yield* new PluginInvalid({ code: "plugin_slug_required", subject: "" });
    const repoUrl = input.repoUrl.trim();
    const cacheKey = `${slug}::${repoUrl}`;
    const now = yield* Clock.currentTimeMillis;
    const cached = remoteInspectCache.get(cacheKey);
    if (cached && now - cached.at < REMOTE_INSPECT_TTL_MS) {
      return cached.data;
    }

    const bundle = yield* fetchRemoteBundle(http, guards, env, slug, repoUrl);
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
    remoteInspectCache.set(cacheKey, { at: now, data });
    return data;
  });

  const readRemoteFile = Effect.fn("Plugins.readRemoteFile")(function* (
    repoUrl: string,
    rawPath: string,
  ) {
    const cleanPath = normalizePluginFilePath(rawPath);
    const gh = parseGitHubRepoUrl(repoUrl);
    if (!gh) {
      return yield* new PluginInvalid({ code: "unsupported_plugin_repo_url", subject: "" });
    }

    const prefix = gh.subpath ? `${encodeGitHubPath(gh.subpath)}/` : "";
    const rawUrl = `https://raw.githubusercontent.com/${gh.owner}/${gh.repo}/${encodeURIComponent(gh.ref)}/${prefix}${encodeGitHubPath(cleanPath)}`;

    const content = yield* fetchRawFile(rawUrl, cleanPath, rawGitHubHeaders(env));
    return { path: cleanPath, content };
  });

  const install = Effect.fn("Plugins.install")(function* (input: {
    slug: string;
    repoUrl: string;
    sourceId?: string | null;
    preserveEnabled?: boolean;
    preserveInstalledAt?: number;
  }) {
    // A caller-minted `plg_…` ID is preserved verbatim; a missing/unusable
    // slug mints a fresh `plg_…` ID instead of failing.
    const slug = resolvePluginSlug(input.slug) || newPluginId();

    const bundle = yield* fetchRemoteBundle(http, guards, env, slug, input.repoUrl);
    return yield* persistPlugin({
      ...bundle,
      sourceId: input.sourceId,
      preserveEnabled: input.preserveEnabled,
      preserveInstalledAt: input.preserveInstalledAt,
    });
  });

  const persistPlugin = Effect.fnUntraced(function* (input: {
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
  }) {
    const now = yield* Clock.currentTimeMillis;
    // Exact match only: input.slug is already the canonical stored key, and a
    // broad name lookup could match a different plugin.
    const existing = getByExactSlug(input.slug);
    const enabled =
      input.preserveEnabled !== undefined ? input.preserveEnabled : (existing?.enabled ?? true);
    const installedAt = input.preserveInstalledAt ?? existing?.installedAt ?? now;
    const name = input.manifest.name?.trim() || input.slug;
    const description = input.manifest.description?.trim() || "";
    const version = input.manifest.version?.trim() || "0.0.0";
    const categories = extractCategories(input.manifest);
    const author = extractAuthor(input.manifest.author) ?? null;

    sql.exec(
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
      yield* encodeJson(input.manifest),
      yield* encodeJson(input.files),
      yield* encodeJson(input.filePaths),
      yield* encodeJson(input.connectors),
      yield* encodeJson(input.skills.map(({ bodyMd: _body, ...meta }) => meta)),
      yield* encodeJson(input.commands),
      yield* encodeJson(input.agents),
      yield* encodeJson(input.hooks),
      yield* encodeJson(categories),
      author,
      enabled ? 1 : 0,
      installedAt,
      now,
    );

    const pluginSource = `plugin:${input.slug}`;
    const prevOwned = (yield* skills.list())
      .filter((s) => s.source === pluginSource)
      .map((s) => s.name);
    const syncedNames = new Set<string>();
    for (const sk of input.skills) {
      if (!sk.bodyMd) continue;
      const saved = yield* skills.upsert({
        name: sk.name,
        description: sk.description,
        source: pluginSource,
        commitSha: input.commitSha,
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
        yield* skills.delete(oldName);
      }
    }

    yield* events.changed("plugins", { action: "upsert", id: input.slug });
    return getByExactSlug(input.slug)!;
  });

  const readFile = Effect.fn("Plugins.readFile")(function* (
    slugOrIdOrName: string,
    rawPath: string,
  ) {
    const cleanPath = normalizePluginFilePath(rawPath);
    const plugin = yield* get(slugOrIdOrName);
    if (!plugin)
      return yield* new PluginInvalid({ code: "plugin_not_found", subject: slugOrIdOrName });

    if (Object.prototype.hasOwnProperty.call(plugin.files, cleanPath)) {
      return { path: cleanPath, content: plugin.files[cleanPath]! };
    }

    if (plugin.repoUrl.startsWith("upload://")) {
      return yield* new PluginInvalid({ code: "plugin_file_not_found", subject: cleanPath });
    }

    const gh = parseGitHubRepoUrl(plugin.repoUrl);
    if (!gh) {
      return yield* new PluginInvalid({ code: "plugin_file_not_found", subject: cleanPath });
    }

    const ref = plugin.commitSha || gh.ref || "main";
    const prefix = gh.subpath ? `${encodeGitHubPath(gh.subpath)}/` : "";
    const rawUrl = `https://raw.githubusercontent.com/${gh.owner}/${gh.repo}/${ref}/${prefix}${encodeGitHubPath(cleanPath)}`;

    const content = yield* fetchRawFile(rawUrl, cleanPath, { "user-agent": "kiko-agent" });

    const byteLength = new TextEncoder().encode(content).byteLength;
    if (byteLength <= MAX_LAZY_CACHE_BYTES) {
      const nextFiles = { ...plugin.files, [cleanPath]: content };
      const existingPaths = plugin.filePaths ?? [];
      const nextPaths = existingPaths.includes(cleanPath)
        ? existingPaths
        : [...existingPaths, cleanPath].sort();
      sql.exec(
        `UPDATE tock_plugins SET files_json = ?, file_paths_json = ?, updated_at = ? WHERE slug = ?`,
        yield* encodeJson(nextFiles),
        yield* encodeJson(nextPaths),
        yield* Clock.currentTimeMillis,
        plugin.slug,
      );
    }

    return { path: cleanPath, content };
  });

  const uploadArchive = Effect.fn("Plugins.uploadArchive")(function* (
    filename: string,
    contentBase64: string,
  ): Effect.fn.Return<PluginUploadResult, PluginFailure> {
    const cleanFilename = filename.trim().split(/[/\\]/).pop() || "";
    if (!cleanFilename)
      return yield* new PluginInvalid({ code: "upload_filename_required", subject: "" });
    const lowerName = cleanFilename.toLowerCase();
    const bytes = decodeBase64(contentBase64);
    const decoder = new TextDecoder();

    if (lowerName.endsWith(".md")) {
      const text = decoder.decode(bytes);
      if (text.includes("\u0000"))
        return yield* new PluginInvalid({ code: "invalid_markdown_upload", subject: "" });
      // Unparseable frontmatter falls back to the file name.
      const fm = safeFrontmatter(text);
      const parsedName = fm?.name;
      const parsedDesc = fm?.description;
      const fallbackName = normalizeSlug(fileStem(cleanFilename)) || newSkillId();
      const saved = yield* skills.upsert({
        name: parsedName || fallbackName,
        description: parsedDesc,
        source: "upload",
        bodyMd: text.slice(0, MAX_FILE_CHARS),
      });
      return {
        kind: "skill",
        slug: saved.name,
        name: parsedName?.trim() || saved.name,
      };
    }

    if (!lowerName.endsWith(".zip") && !lowerName.endsWith(".skill")) {
      return yield* new PluginInvalid({ code: "unsupported_upload_format", subject: "" });
    }

    const rawEntries = yield* Effect.promise(() =>
      unzipFiltered(bytes, {
        maxEntryBytes: MAX_UNPACKED_ENTRY_BYTES,
        maxTotalBytes: MAX_UNPACKED_TOTAL_BYTES,
        acceptName: (name) =>
          !name.endsWith("/") &&
          !name.startsWith("__MACOSX/") &&
          !name.includes("/__MACOSX/") &&
          !name.split("/").some((part) => part === ".DS_Store"),
      }),
    );
    const entries = stripCommonTopFolder(rawEntries);
    const filePaths = Object.keys(entries).sort();
    if (filePaths.length === 0) {
      return yield* new PluginInvalid({
        code: "archive_missing_plugin_or_skill_manifest",
        subject: "",
      });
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
      if (manifestPath && files[manifestPath])
        manifest = decodeManifest(files[manifestPath]!) as PluginManifestShape;
      const slug = normalizeSlug(manifest.name || fileStem(cleanFilename)) || newPluginId();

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

      const saved = yield* persistPlugin({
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
        return yield* new PluginInvalid({
          code: "archive_missing_plugin_or_skill_manifest",
          subject: "",
        });
      }
      const skillDir = skillPath.includes("/")
        ? skillPath.slice(0, skillPath.lastIndexOf("/") + 1)
        : "";
      const companionFiles: Record<string, string> = {};
      for (const [fp, content] of Object.entries(files)) {
        if (fp === skillPath) continue;
        if (skillDir) {
          if (fp.startsWith(skillDir)) companionFiles[fp.slice(skillDir.length)] = content;
        } else {
          companionFiles[fp] = content;
        }
      }
      const fallback =
        normalizeSlug(skillFallbackName(skillPath, fileStem(cleanFilename))) || newSkillId();
      const parsed = parseSkillEntry(skillPath, bodyMd, fallback);
      const saved = yield* skills.upsert({
        name: parsed.name || fallback,
        description: parsed.description,
        source: "upload",
        bodyMd,
        files: companionFiles,
      });
      return {
        kind: "skill",
        slug: saved.name,
        name: parsed.name || saved.name,
      };
    }

    return yield* new PluginInvalid({
      code: "archive_missing_plugin_or_skill_manifest",
      subject: "",
    });
  });

  const toggle = Effect.fn("Plugins.toggle")(function* (slugOrIdOrName: string, enabled: boolean) {
    const existing = yield* get(slugOrIdOrName);
    if (!existing)
      return yield* new PluginInvalid({ code: "plugin_not_found", subject: slugOrIdOrName });
    const slug = existing.slug;
    sql.exec(
      `UPDATE tock_plugins SET enabled = ?, updated_at = ? WHERE slug = ?`,
      enabled ? 1 : 0,
      yield* Clock.currentTimeMillis,
      slug,
    );
    yield* skills.setEnabledBySource(`plugin:${slug}`, enabled);
    yield* events.changed("plugins", { action: "upsert", id: slug });
    return getByExactSlug(slug)!;
  });

  const uninstall = Effect.fn("Plugins.uninstall")(function* (slugOrIdOrName: string) {
    const existing = yield* get(slugOrIdOrName);
    const slug = existing?.slug ?? slugOrIdOrName;
    const deleted = deleteReturningChanged(sql, `DELETE FROM tock_plugins WHERE slug = ?`, slug);
    yield* skills.deleteBySource(`plugin:${slug}`);
    if (deleted) yield* events.changed("plugins", { action: "delete", id: slug });
    return deleted;
  });

  const uninstallBySource = Effect.fn("Plugins.uninstallBySource")(function* (sourceId: string) {
    const slugs = sql
      .exec<{ slug: string }>(`SELECT slug FROM tock_plugins WHERE source_id = ?`, sourceId)
      .toArray()
      .map((r) => r.slug);
    let count = 0;
    for (const slug of slugs) {
      if (yield* uninstall(slug)) count += 1;
    }
    return count;
  });

  const refresh = Effect.fn("Plugins.refresh")(function* (slugOrIdOrName: string) {
    const existing = yield* get(slugOrIdOrName);
    if (!existing)
      return yield* new PluginInvalid({ code: "plugin_not_found", subject: slugOrIdOrName });
    return yield* install({
      slug: existing.slug,
      repoUrl: existing.repoUrl,
      sourceId: existing.sourceId,
      preserveEnabled: existing.enabled,
      preserveInstalledAt: existing.installedAt,
    });
  });

  function mapRow(r: Record<string, SqlStorageValue>): PluginRecord {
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

  return Plugins.of({
    list,
    get,
    findEnabledAgent,
    inspectRemote,
    readRemoteFile,
    install,
    readFile,
    uploadArchive,
    toggle,
    uninstall,
    uninstallBySource,
    refresh,
  });
});

export const layer = Layer.effect(Plugins, make);
