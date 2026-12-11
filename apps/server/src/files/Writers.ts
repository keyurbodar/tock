import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Csv from "effect/encoding/Csv";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { toStoredFileSummary, type FilePutOptions, type StoredFileSummary } from "./file-model.js";
import { Files, type FileTooLarge } from "./Files.js";
import { inferMimeFromName, MIME_BY_FORMAT } from "./mime.js";
import { Workspace } from "./Workspace.js";
import { docxArchive, xlsxArchive } from "./writers/ooxml.js";
import { buildPdfArtifact } from "./writers/pdf.js";
import type { ArtifactInput, GeneratedArtifact, ZipEntrySpec } from "./writers/shared.js";
import {
  basenameOf,
  decodeBase64,
  inferFormat,
  normalizeXlsxSheets,
  parseArtifactInput,
  sanitizeZipEntryName,
  toCsvMatrix,
} from "./writers/spec.js";
import { zipEntries } from "./zip.js";

const ARTIFACT_CONCURRENCY = 4;
const utf8Encoder = new TextEncoder();

/** A file spec the writers cannot turn into bytes; the message is the reason. */
export class WriterFailed extends Schema.TaggedError<WriterFailed>()("WriterFailed", {
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

const writerFailed = (cause: unknown): WriterFailed =>
  new WriterFailed({
    detail: Predicate.isObject(cause) && typeof cause.message === "string" ? cause.message : String(cause),
  });

const attempt = <A>(evaluate: () => A) => Effect.try({ try: evaluate, catch: writerFailed });
const attemptPromise = <A>(evaluate: () => Promise<A>) => Effect.tryPromise({ try: evaluate, catch: writerFailed });

/** Generated documents (JSON, text, CSV, ZIP, XLSX, PDF, DOCX, binary) and storing them as files. */
export class Writers extends Context.Service<
  Writers,
  {
    /** One file's bytes from a spec, not stored. ZIP entries may pull stored files and workspace text. */
    readonly generate: (input: ArtifactInput) => Effect.Effect<GeneratedArtifact, WriterFailed>;
    /** Parses, generates and stores every spec in parallel; when one fails, the files already stored are deleted. */
    readonly createStored: (
      specs: readonly unknown[],
      sessionId: string | null,
    ) => Effect.Effect<StoredFileSummary[], WriterFailed | FileTooLarge>;
  }
>()("@kiko/server/files/Writers") {}

const encodeCsvRows = (rows: readonly (readonly string[])[], delimiter: "," | "\t") =>
  rows.length === 0
    ? Effect.succeed("")
    : Stream.fromIterable(rows).pipe(
        Stream.pipeThroughChannel(Csv.encodeString({ delimiter, newline: "\n" })),
        Stream.mkString,
        Effect.map((text) => (text.endsWith("\n") ? text.slice(0, -1) : text)),
        Effect.mapError(writerFailed),
      );

const buildCsvText = (input: ArtifactInput, delimiter: "," | "\t"): Effect.Effect<string, WriterFailed> => {
  if (input.rows !== undefined) return encodeCsvRows(toCsvMatrix(input.rows), delimiter);
  if (Array.isArray(input.data)) return encodeCsvRows(toCsvMatrix(input.data), delimiter);
  if (input.content !== undefined) return Effect.succeed(input.content);
  return Effect.fail(new WriterFailed({ detail: "csv_rows_or_content_required" }));
};

/** Generated documents carry their own text; archives and opaque binaries are stored unread. */
function putOptions(artifact: GeneratedArtifact): FilePutOptions | undefined {
  if (artifact.preExtracted) return { preExtracted: artifact.preExtracted };
  if (artifact.format === "binary" || artifact.format === "zip") return { skipExtract: true };
  return undefined;
}

const make = Effect.gen(function* () {
  const files = yield* Files;
  const workspace = yield* Workspace;

  const zipEntry = Effect.fnUntraced(function* (entry: ZipEntrySpec) {
    if (entry.fileId) {
      const found = yield* files.get(entry.fileId);
      if (!found) return yield* new WriterFailed({ detail: `zip_entry_file_not_found:${entry.fileId}` });
      return [yield* attempt(() => sanitizeZipEntryName(entry.name || found.meta.name)), found.bytes] as const;
    }
    if (entry.workspacePath) {
      const path = entry.workspacePath;
      const text = yield* workspace.read(path).pipe(Effect.mapError(writerFailed));
      if (text === null) return yield* new WriterFailed({ detail: `zip_entry_workspace_not_found:${path}` });
      return [yield* attempt(() => sanitizeZipEntryName(entry.name || basenameOf(path))), utf8Encoder.encode(text)] as const;
    }
    if (!entry.name) return yield* new WriterFailed({ detail: "zip_entry_name_required" });
    const name = entry.name;
    const cleanName = yield* attempt(() => sanitizeZipEntryName(name));
    if (entry.base64 !== undefined) {
      const base64 = entry.base64;
      return [cleanName, yield* attempt(() => decodeBase64(base64))] as const;
    }
    if (entry.content !== undefined) return [cleanName, utf8Encoder.encode(entry.content)] as const;
    return yield* new WriterFailed({ detail: `zip_entry_content_required:${cleanName}` });
  });

  const buildZipBytes = Effect.fnUntraced(function* (entries: readonly ZipEntrySpec[]) {
    const resolved = yield* Effect.forEach(entries, zipEntry, { concurrency: 4 });
    const archive: Record<string, Uint8Array> = {};
    for (const [entryName, bytes] of resolved) archive[entryName] = bytes;
    return yield* zipEntries(archive);
  });

  const generate = Effect.fn("Writers.generate")(function* (input: ArtifactInput) {
    const name = input.name.trim();
    if (!name) return yield* new WriterFailed({ detail: "artifact_name_required" });
    const format = inferFormat(input);
    const defaultMime = format === "binary" ? inferMimeFromName(name) : MIME_BY_FORMAT[format];
    const mime = input.mime?.trim() || defaultMime;

    switch (format) {
      case "json": {
        const data = input.data;
        const content = input.content;
        if (data === undefined && content === undefined) {
          return yield* new WriterFailed({ detail: "json_data_or_content_required" });
        }
        const jsonText = yield* attempt(() =>
          JSON.stringify(data !== undefined ? data : (JSON.parse(content!) as unknown), null, 2),
        );
        return {
          name,
          mime,
          bytes: utf8Encoder.encode(jsonText),
          format,
          preExtracted: { kind: "text", text: jsonText },
        } satisfies GeneratedArtifact;
      }
      case "md":
      case "text":
      case "html":
      case "xml":
      case "svg":
      case "ics": {
        const text = input.content ?? input.markdown;
        if (text === undefined) return yield* new WriterFailed({ detail: `content_required_for_${format}` });
        return {
          name,
          mime,
          bytes: utf8Encoder.encode(text),
          format,
          ...(format !== "ics" ? { preExtracted: { kind: "text", text } } : {}),
        } satisfies GeneratedArtifact;
      }
      case "csv":
      case "tsv": {
        const csvText = yield* buildCsvText(input, format === "tsv" ? "\t" : ",");
        return { name, mime, bytes: utf8Encoder.encode(csvText), format } satisfies GeneratedArtifact;
      }
      case "binary": {
        const base64 = input.base64;
        if (base64 === undefined) return yield* new WriterFailed({ detail: "binary_base64_required" });
        return { name, mime, bytes: yield* attempt(() => decodeBase64(base64)), format } satisfies GeneratedArtifact;
      }
      case "zip": {
        if (!input.entries) return yield* new WriterFailed({ detail: "zip_entries_required" });
        return { name, mime, bytes: yield* buildZipBytes(input.entries), format } satisfies GeneratedArtifact;
      }
      case "xlsx": {
        const { archive, preExtracted } = yield* attempt(() => xlsxArchive(normalizeXlsxSheets(input)));
        return { name, mime, format, bytes: yield* zipEntries(archive), preExtracted } satisfies GeneratedArtifact;
      }
      case "pdf": {
        const built = yield* attemptPromise(() => buildPdfArtifact(input));
        return { name, mime, format, ...built } satisfies GeneratedArtifact;
      }
      case "docx": {
        const { archive, preExtracted } = yield* attempt(() => docxArchive(input));
        return { name, mime, format, bytes: yield* zipEntries(archive), preExtracted } satisfies GeneratedArtifact;
      }
    }
  });

  const createStored = Effect.fn("Writers.createStored")(function* (specs: readonly unknown[], sessionId: string | null) {
    const parsed = yield* attempt(() => specs.map((spec) => parseArtifactInput(spec)));
    if (parsed.length === 0) return yield* new WriterFailed({ detail: "files_array_empty" });
    const exits = yield* Effect.forEach(
      parsed,
      (spec) =>
        Effect.exit(
          Effect.flatMap(generate(spec), (item) => files.put(item.name, item.mime, item.bytes, sessionId, putOptions(item))),
        ),
      { concurrency: ARTIFACT_CONCURRENCY },
    );
    const created = exits.filter(Exit.isSuccess).map((exit) => exit.value);
    const failed = exits.find(Exit.isFailure);
    if (failed) {
      yield* Effect.forEach(created, (meta) => files.delete(meta.id), { concurrency: ARTIFACT_CONCURRENCY, discard: true });
      return yield* Effect.failCause(failed.cause);
    }
    return created.map(toStoredFileSummary);
  });

  return Writers.of({ generate, createStored });
});

export const layer = Layer.effect(Writers, make);
