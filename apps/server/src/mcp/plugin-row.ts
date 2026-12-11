import { parseJsonSafe } from "./plugin-bundle.js";
import {
  type CatalogConnectorSpec,
  type CatalogSkillSpec,
  type PluginAgentSpec,
  type PluginCommandSpec,
  type PluginHookSpec,
  type PluginRecord,
} from "@kiko/protocol";

export function pluginFromRow(r: Record<string, SqlStorageValue>): PluginRecord {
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
