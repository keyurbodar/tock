import type { ExtractedDocument } from "../file-model.js";
import type { ArtifactFormat } from "../mime.js";

export type CellScalar = string | number | boolean | null | undefined;

export interface ArtifactTable {
  readonly headers?: readonly string[];
  readonly rows: readonly (readonly CellScalar[])[];
}

export interface ArtifactSheet {
  readonly name: string;
  readonly headers?: readonly string[];
  readonly rows: readonly (readonly CellScalar[])[];
}

export interface ZipEntrySpec {
  readonly name?: string;
  readonly fileId?: string;
  readonly workspacePath?: string;
  readonly content?: string;
  readonly base64?: string;
}

export interface ArtifactInput {
  readonly name: string;
  readonly format?: ArtifactFormat;
  readonly mime?: string;
  readonly content?: string;
  readonly markdown?: string;
  readonly title?: string;
  readonly data?: unknown;
  readonly rows?: readonly unknown[];
  readonly sheets?: readonly ArtifactSheet[];
  readonly tables?: readonly ArtifactTable[];
  readonly entries?: readonly ZipEntrySpec[];
  readonly base64?: string;
}

export interface ArtifactResolvers {
  readonly readFileBytes?: (
    fileId: string,
  ) => Promise<{ readonly name: string; readonly bytes: Uint8Array } | null>;
  readonly readWorkspaceText?: (path: string) => string | null;
}

export interface GeneratedArtifact {
  readonly name: string;
  readonly mime: string;
  readonly bytes: Uint8Array;
  readonly format: ArtifactFormat;
  readonly preExtracted?: ExtractedDocument;
}

export type MarkdownBlock =
  | { readonly kind: "heading"; readonly level: 1 | 2 | 3; readonly text: string }
  | { readonly kind: "bullet"; readonly text: string }
  | { readonly kind: "paragraph"; readonly text: string };

export function formatCellText(val: CellScalar): string {
  if (val === null || val === undefined) return "";
  return String(val);
}

function stripInlineMarkdown(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/(^|\s)\*([^*]+)\*(?=\s|[.,;:!?)]|$)/g, "$1$2")
    .replace(/(^|\s)_([^_]+)_(?=\s|[.,;:!?)]|$)/g, "$1$2");
}

export function parseMarkdownBlocks(source: string): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  const paragraphLines: string[] = [];

  const flushParagraph = () => {
    if (paragraphLines.length === 0) return;
    blocks.push({ kind: "paragraph", text: stripInlineMarkdown(paragraphLines.join(" ").trim()) });
    paragraphLines.length = 0;
  };

  for (const rawLine of source.replace(/\r\n/g, "\n").split("\n")) {
    const line = rawLine.trim();
    if (!line) {
      flushParagraph();
      continue;
    }
    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(line);
    if (headingMatch) {
      flushParagraph();
      const hashes = headingMatch[1]!;
      const level: 1 | 2 | 3 = hashes.length === 1 ? 1 : hashes.length === 2 ? 2 : 3;
      blocks.push({ kind: "heading", level, text: stripInlineMarkdown(headingMatch[2]!.trim()) });
      continue;
    }
    const bulletMatch = /^(?:[-*+]\s+|\d+\.\s+)(.+)$/.exec(line);
    if (bulletMatch) {
      flushParagraph();
      blocks.push({ kind: "bullet", text: stripInlineMarkdown(bulletMatch[1]!.trim()) });
      continue;
    }
    paragraphLines.push(line);
  }

  flushParagraph();
  return blocks;
}

export function formatMarkdownTable(rows: readonly (readonly string[])[]): string {
  const colCount = rows.reduce((max, row) => Math.max(max, row.length), 0);
  if (rows.length === 0 || colCount === 0) return "";
  const escapeCell = (v: string) => v.replace(/\r?\n/g, " ").replace(/\|/g, "\\|").trim();
  const renderRow = (row: readonly string[]) =>
    `| ${Array.from({ length: colCount }, (_, i) => escapeCell(row[i] ?? "")).join(" | ")} |`;
  return [
    renderRow(rows[0]!),
    `| ${Array.from({ length: colCount }, () => "---").join(" | ")} |`,
    ...rows.slice(1).map(renderRow),
  ].join("\n");
}
