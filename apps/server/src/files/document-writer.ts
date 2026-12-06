import { formatMention } from "@tock/protocol";
import { runSettledBounded } from "../lib/effect.js";
import type { FilePutOptions, FileSearchWithMetaHit } from "./store.js";
import { ARTIFACT_FORMATS, inferMimeFromName, type ArtifactFormat } from "./mime.js";
import {
  generateArtifact,
  parseArtifactInput,
  type ArtifactInput,
  type ArtifactResolvers,
  type ArtifactSheet,
  type ArtifactTable,
  type CellScalar,
  type GeneratedArtifact,
  type ZipEntrySpec,
} from "./writers/index.js";

export { ARTIFACT_FORMATS, generateArtifact, inferMimeFromName, parseArtifactInput };
export type {
  ArtifactFormat,
  ArtifactInput,
  ArtifactResolvers,
  ArtifactSheet,
  ArtifactTable,
  CellScalar,
  GeneratedArtifact,
  ZipEntrySpec,
};

export interface StoredFileSummary {
  readonly id: string;
  readonly name: string;
  readonly mime: string;
  readonly size: number;
  readonly url: string;
  readonly ref: string;
}

export interface StoredFileSearchItem extends StoredFileSummary {
  readonly createdAt: number;
  readonly snippet?: string;
}

type StoredFileMetaLike = {
  readonly id: string;
  readonly name: string;
  readonly mime: string;
  readonly size: number;
  readonly createdAt: number;
};

const ARTIFACT_CONCURRENCY = 4;

export function formatFileRef(id: string, name: string): string {
  return formatMention("file", `${id}/${name}`);
}

export function createArtifactResolvers(
  files: {
    get(
      id: string,
    ): Promise<{ readonly meta: { readonly name: string }; readonly bytes: Uint8Array } | null>;
  },
  workspace?: { read(path: string): string | null },
): ArtifactResolvers {
  return {
    readFileBytes: async (fileId) => {
      const found = await files.get(fileId);
      return found ? { name: found.meta.name, bytes: found.bytes } : null;
    },
    readWorkspaceText: (path) => workspace?.read(path) ?? null,
  };
}

export function toStoredFileSummary(meta: {
  readonly id: string;
  readonly name: string;
  readonly mime: string;
  readonly size: number;
}): StoredFileSummary {
  return {
    id: meta.id,
    name: meta.name,
    mime: meta.mime,
    size: meta.size,
    url: `/api/files/${meta.id}`,
    ref: formatFileRef(meta.id, meta.name),
  };
}

function buildPutOptions(artifact: GeneratedArtifact): FilePutOptions | undefined {
  if (artifact.preExtracted) {
    return { preExtracted: artifact.preExtracted };
  }
  if (artifact.format === "binary" || artifact.format === "zip") {
    return { skipExtract: true };
  }
  return undefined;
}

export async function createStoredArtifacts(
  files: {
    put(
      name: string,
      mime: string,
      bytes: Uint8Array,
      sessionId?: string | null,
      opts?: FilePutOptions,
    ): Promise<Omit<StoredFileMetaLike, "createdAt">>;
    delete(id: string): Promise<boolean>;
  },
  specs: readonly ArtifactInput[],
  resolvers: ArtifactResolvers,
  sessionId: string | null = null,
): Promise<StoredFileSummary[]> {
  if (specs.length === 0) {
    throw new Error("files_array_empty");
  }

  const settled = await runSettledBounded(specs, ARTIFACT_CONCURRENCY, async (spec) => {
    const item = await generateArtifact(spec, resolvers);
    return files.put(item.name, item.mime, item.bytes, sessionId, buildPutOptions(item));
  });

  const created: Array<Omit<StoredFileMetaLike, "createdAt">> = [];
  let firstError: unknown;
  let hasError = false;

  for (const result of settled) {
    if (result.ok) {
      created.push(result.value);
    } else if (!hasError) {
      hasError = true;
      firstError = result.error;
    }
  }

  if (hasError) {
    await runSettledBounded(created, ARTIFACT_CONCURRENCY, (item) => files.delete(item.id));
    throw firstError;
  }

  return created.map(toStoredFileSummary);
}

export function searchStoredFiles(
  files: {
    searchWithMeta(query: string, limit?: number): readonly FileSearchWithMetaHit[];
    findByNameOrMime(query: string, limit?: number): readonly StoredFileMetaLike[];
  },
  query: string,
  limit = 20,
): StoredFileSearchItem[] {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const safeLimit = Math.min(50, Math.max(1, Math.trunc(limit)));
  const seen = new Set<string>();
  const results: StoredFileSearchItem[] = [];

  for (const hit of files.searchWithMeta(trimmed, safeLimit)) {
    if (seen.has(hit.meta.id)) continue;
    seen.add(hit.meta.id);
    results.push({
      ...toStoredFileSummary(hit.meta),
      createdAt: hit.meta.createdAt,
      ...(hit.snippet ? { snippet: hit.snippet } : {}),
    });
    if (results.length >= safeLimit) return results;
  }

  for (const meta of files.findByNameOrMime(trimmed, safeLimit)) {
    if (seen.has(meta.id)) continue;
    seen.add(meta.id);
    results.push({
      ...toStoredFileSummary(meta),
      createdAt: meta.createdAt,
    });
    if (results.length >= safeLimit) break;
  }

  return results;
}
