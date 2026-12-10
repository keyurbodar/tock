import { formatArtifactValue } from "./d3-helpers";
import type { ProvenanceMap } from "./schema";

export interface DataMarkdownBinding {
  readonly source: string;
  readonly row: number;
  readonly col: string;
  readonly format?: string;
  readonly value: unknown;
  readonly formatted: string;
}

export interface CompiledDataMarkdown {
  readonly html: string;
  readonly bindings: DataMarkdownBinding[];
}

const BINDING_RE =
  /\{\{\s*([a-zA-Z0-9_-]+)(?:\[(\d+)\])?\.([a-zA-Z0-9_-]+)(?:\s*\|\s*([^}|]+?))?\s*\}\}/g;

const PLACEHOLDER_PREFIX = "\u0000ARTVAL";
const PLACEHOLDER_SUFFIX = "\u0000";
const PLACEHOLDER_RE = /\u0000ARTVAL(\d+)\u0000/g;

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function safeHref(raw: string): string {
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith("https://") ||
    lower.startsWith("http://") ||
    lower.startsWith("mailto:") ||
    trimmed.startsWith("/") ||
    trimmed.startsWith("#")
  ) {
    return trimmed;
  }
  return "#";
}

function decodeHtmlEntities(value: string): string {
  return value
    .replaceAll("&amp;", "&")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">");
}

function buildArtValTag(binding: DataMarkdownBinding): string {
  const attrs = [
    `data-art-source="${escapeHtml(binding.source)}"`,
    `data-art-row="${binding.row}"`,
    `data-art-col="${escapeHtml(binding.col)}"`,
  ];
  if (binding.format !== undefined) {
    attrs.push(`data-art-format="${escapeHtml(binding.format)}"`);
  }
  return `<art-val ${attrs.join(" ")}>${escapeHtml(binding.formatted)}</art-val>`;
}

function resolveSegmentBindings(
  segment: string,
  provenance: ProvenanceMap,
  bindings: DataMarkdownBinding[],
  tags: string[],
  values?: string[],
): string {
  return segment.replace(
    BINDING_RE,
    (fullMatch, sourceId: string, rowRaw: string | undefined, col: string, fmtRaw: string | undefined) => {
      const entry = provenance[sourceId];
      if (!entry) {
        return fullMatch;
      }
      const row = rowRaw !== undefined ? Number.parseInt(rowRaw, 10) : 0;
      const fmt = fmtRaw?.trim();
      const format = fmt && fmt.length > 0 ? fmt : undefined;
      const rowData = entry.rows[row];
      const value = rowData !== undefined ? rowData[col] : undefined;
      const formatted = formatArtifactValue(value, format);
      const binding: DataMarkdownBinding =
        format !== undefined
          ? { source: sourceId, row, col, format, value, formatted }
          : { source: sourceId, row, col, value, formatted };
      bindings.push(binding);
      const idx = tags.length;
      tags.push(buildArtValTag(binding));
      values?.push(binding.formatted);
      return `${PLACEHOLDER_PREFIX}${idx}${PLACEHOLDER_SUFFIX}`;
    },
  );
}

function renderInline(
  text: string,
  provenance: ProvenanceMap,
  bindings: DataMarkdownBinding[],
): string {
  const codeSpans: string[] = [];
  const tags: string[] = [];

  const withCodePlaceholders = text.replace(/`([^`]+)`/g, (_m, code: string) => {
    const idx = codeSpans.length;
    codeSpans.push(`<code>${escapeHtml(code)}</code>`);
    return `\u0000CODE${idx}\u0000`;
  });

  const bindingValues: string[] = [];
  const withBindings = resolveSegmentBindings(
    withCodePlaceholders,
    provenance,
    bindings,
    tags,
    bindingValues,
  );

  let html = escapeHtml(withBindings);

  // Expand binding placeholders inside URLs to their raw formatted values so
  // `[docs]({{kpis.url}})` resolves before the href safety check.
  const expandUrl = (url: string): string =>
    decodeHtmlEntities(
      url.replace(PLACEHOLDER_RE, (_m, idxStr: string) => {
        const idx = Number.parseInt(idxStr, 10);
        return bindingValues[idx] ?? "";
      }),
    );

  // Images must be handled before links, or `![alt](src)` becomes `!<a…>`.
  html = html.replace(
    /!\[([^\]]*)\]\(([^)\s]+)\)/g,
    (_m, label: string, url: string) =>
      `<img src="${escapeHtml(safeHref(expandUrl(url)))}" alt="${label}">`,
  );
  html = html.replace(
    /\[([^\]]+)\]\(([^)\s]+)\)/g,
    (_m, label: string, url: string) =>
      `<a href="${escapeHtml(safeHref(expandUrl(url)))}">${label}</a>`,
  );

  // Protect href/src attribute values from emphasis processing (URLs often
  // contain underscores/asterisks that are not emphasis markers).
  const protectedUrls: string[] = [];
  html = html.replace(/(href|src)="([^"]*)"/g, (_m, attr: string, url: string) => {
    const idx = protectedUrls.length;
    protectedUrls.push(url);
    return `${attr}="\u0000HREF${idx}\u0000"`;
  });

  html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  html = html.replace(/__([^_]+)__/g, "<strong>$1</strong>");
  html = html.replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, "<em>$1</em>");
  // Underscore emphasis only at word boundaries, so snake_case_words and
  // identifiers like `my_function_name` are left intact.
  html = html.replace(/(?<![A-Za-z0-9_])_([^_]+)_(?![A-Za-z0-9_])/g, "<em>$1</em>");

  html = html.replace(/\u0000HREF(\d+)\u0000/g, (_m, idxStr: string) => {
    const idx = Number.parseInt(idxStr, 10);
    return protectedUrls[idx] ?? "";
  });

  html = html.replace(PLACEHOLDER_RE, (_m, idxStr: string) => {
    const idx = Number.parseInt(idxStr, 10);
    return tags[idx] ?? "";
  });

  html = html.replace(/\u0000CODE(\d+)\u0000/g, (_m, idxStr: string) => {
    const idx = Number.parseInt(idxStr, 10);
    return codeSpans[idx] ?? "";
  });

  return html;
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("|")) return false;
  const cells = trimmed
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|");
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell.trim()));
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim();
  const body = trimmed
    .replace(/^\|/, "")
    .replace(/(?<!\\)\|$/, "");
  const cells: string[] = [];
  let current = "";
  for (let idx = 0; idx < body.length; idx += 1) {
    const ch = body[idx]!;
    if (ch === "\\" && body[idx + 1] === "|") {
      current += "|";
      idx += 1;
    } else if (ch === "|") {
      cells.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current);
  return cells.map((cell) => cell.trim());
}

export function compileDataMarkdown(
  markdown: string,
  provenance: ProvenanceMap,
): CompiledDataMarkdown {
  const bindings: DataMarkdownBinding[] = [];
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const blocks: string[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const trimmed = line.trim();

    if (trimmed.length === 0) {
      i += 1;
      continue;
    }

    const fenceMatch = /^```([a-zA-Z0-9_-]*)\s*$/.exec(trimmed);
    if (fenceMatch) {
      const lang = fenceMatch[1];
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/.test(lines[i]!.trim())) {
        codeLines.push(lines[i]!);
        i += 1;
      }
      if (i < lines.length) i += 1;
      const langAttr = lang ? ` class="language-${escapeHtml(lang)}"` : "";
      blocks.push(`<pre><code${langAttr}>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
      continue;
    }

    const headingMatch = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1]!.length;
      const content = renderInline(headingMatch[2]!, provenance, bindings);
      blocks.push(`<h${level}>${content}</h${level}>`);
      i += 1;
      continue;
    }

    if (/^(?:---+|\*\*\*+|___+)$/.test(trimmed)) {
      blocks.push("<hr>");
      i += 1;
      continue;
    }

    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i]!.trim().startsWith(">")) {
        quoteLines.push(lines[i]!.trim().replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push(
        `<blockquote><p>${renderInline(quoteLines.join(" "), provenance, bindings)}</p></blockquote>`,
      );
      continue;
    }

    if (trimmed.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1]!)) {
      const headers = splitTableRow(trimmed);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i]!.trim().includes("|") && lines[i]!.trim().length > 0) {
        bodyRows.push(splitTableRow(lines[i]!));
        i += 1;
      }
      const headHtml = headers
        .map((cell) => `<th>${renderInline(cell, provenance, bindings)}</th>`)
        .join("");
      const bodyHtml = bodyRows
        .map(
          (row) =>
            `<tr>${row.map((cell) => `<td>${renderInline(cell, provenance, bindings)}</td>`).join("")}</tr>`,
        )
        .join("");
      blocks.push(`<table><thead><tr>${headHtml}</tr></thead><tbody>${bodyHtml}</tbody></table>`);
      continue;
    }

    if (/^[-*+]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i]!.trim())) {
        items.push(
          `<li>${renderInline(lines[i]!.trim().replace(/^[-*+]\s+/, ""), provenance, bindings)}</li>`,
        );
        i += 1;
      }
      blocks.push(`<ul>${items.join("")}</ul>`);
      continue;
    }

    if (/^\d+\.\s+/.test(trimmed)) {
      const startMatch = /^(\d+)\.\s+/.exec(trimmed);
      const startNum = startMatch ? Number.parseInt(startMatch[1]!, 10) : 1;
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i]!.trim())) {
        items.push(
          `<li>${renderInline(lines[i]!.trim().replace(/^\d+\.\s+/, ""), provenance, bindings)}</li>`,
        );
        i += 1;
      }
      const startAttr = startNum !== 1 ? ` start="${startNum}"` : "";
      blocks.push(`<ol${startAttr}>${items.join("")}</ol>`);
      continue;
    }

    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i]!.trim();
      if (
        cur.length === 0 ||
        cur.startsWith("```") ||
        /^#{1,6}\s+/.test(cur) ||
        /^(?:---+|\*\*\*+|___+)$/.test(cur) ||
        cur.startsWith(">") ||
        /^[-*+]\s+/.test(cur) ||
        /^\d+\.\s+/.test(cur) ||
        (cur.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1]!))
      ) {
        break;
      }
      paraLines.push(cur);
      i += 1;
    }
    blocks.push(`<p>${renderInline(paraLines.join(" "), provenance, bindings)}</p>`);
  }

  return {
    html: blocks.join("\n"),
    bindings,
  };
}
