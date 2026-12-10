import type { ArtifactAppearance, ArtifactKind, ArtifactMode, ProvenanceMap } from "./bridge";
import { ARTIFACT_RUNTIME_CSS, ARTIFACT_RUNTIME_SCRIPT } from "./elements";

export const DEFAULT_ECHARTS_CDN_URL = "/vendor/echarts.min.js";

export interface CompileArtifactOptions {
  readonly title: string;
  readonly kind: ArtifactKind;
  readonly bodyHtml: string;
  readonly themeCss?: string;
  readonly customCss?: string;
  readonly customScript?: string;
  readonly provenance?: ProvenanceMap;
  readonly appearance?: ArtifactAppearance;
  readonly mode?: ArtifactMode;
  readonly includeEchartsCdn?: boolean;
}

export function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeStringify(value: unknown, stack: Set<object>): string | undefined {
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "null";
  if (typeof value === "bigint") {
    return value >= BigInt(Number.MIN_SAFE_INTEGER) && value <= BigInt(Number.MAX_SAFE_INTEGER)
      ? String(value)
      : JSON.stringify(value.toString());
  }
  if (typeof value === "string") return JSON.stringify(value);
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? "null" : JSON.stringify(value.toISOString());
  }
  if (typeof value === "object") {
    if (stack.has(value)) return "null";
    stack.add(value);
    try {
      if (Array.isArray(value)) {
        const items = value.map((item) => safeStringify(item, stack) ?? "null");
        return `[${items.join(",")}]`;
      }
      const record = value as Record<string, unknown>;
      const parts: string[] = [];
      for (const key of Object.keys(record)) {
        const serialized = safeStringify(record[key], stack);
        if (serialized === undefined) continue;
        parts.push(`${JSON.stringify(key)}:${serialized}`);
      }
      return `{${parts.join(",")}}`;
    } finally {
      stack.delete(value);
    }
  }
  // undefined / function / symbol: mirrors JSON.stringify omission semantics.
  return undefined;
}

export function escapeJsonForHtmlScript(value: unknown): string {
  const json = safeStringify(value, new Set()) ?? "null";
  return json
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function validateAppearance(value: unknown): ArtifactAppearance {
  return value === "light" || value === "dark" ? value : "dark";
}

function validateMode(value: unknown): ArtifactMode {
  return value === "view" || value === "inspect" || value === "select" ? value : "view";
}

export function escapeInlineStyleContent(css: string): string {
  return css.replace(/<\/style/gi, "<\\/style");
}

export function escapeInlineScriptContent(script: string): string {
  return script.replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\!--");
}

export function compileArtifactHtml(options: CompileArtifactOptions): string {
  const appearance: ArtifactAppearance = validateAppearance(options.appearance);
  const mode: ArtifactMode = validateMode(options.mode);
  const safeTitle = escapeHtmlText(options.title);
  const provenanceJson = escapeJsonForHtmlScript(options.provenance ?? {});

  const headParts: string[] = [
    '<meta charset="utf-8" />',
    '<meta name="viewport" content="width=device-width, initial-scale=1" />',
    `<title>${safeTitle}</title>`,
    `<style data-art-runtime>\n${escapeInlineStyleContent(ARTIFACT_RUNTIME_CSS)}\n</style>`,
  ];

  if (options.themeCss && options.themeCss.trim().length > 0) {
    headParts.push(
      `<style data-art-theme>\n${escapeInlineStyleContent(options.themeCss)}\n</style>`,
    );
  }

  if (options.customCss && options.customCss.trim().length > 0) {
    headParts.push(
      `<style data-art-custom>\n${escapeInlineStyleContent(options.customCss)}\n</style>`,
    );
  }

  if (options.includeEchartsCdn) {
    headParts.push(`<script src="${DEFAULT_ECHARTS_CDN_URL}"></script>`);
  }

  headParts.push(`<script data-art-data>window.__KIKO_DATA__ = ${provenanceJson};</script>`);
  headParts.push(
    `<script data-art-runtime>\n${escapeInlineScriptContent(ARTIFACT_RUNTIME_SCRIPT)}\n</script>`,
  );

  const bodyParts: string[] = [options.bodyHtml];

  if (options.customScript && options.customScript.trim().length > 0) {
    bodyParts.push(
      `<script data-art-custom>\n${escapeInlineScriptContent(options.customScript)}\n</script>`,
    );
  }

  return [
    "<!DOCTYPE html>",
    `<html lang="en" data-art-kind="${escapeHtmlText(options.kind)}" data-art-appearance="${appearance}" data-art-mode="${mode}">`,
    "<head>",
    ...headParts,
    "</head>",
    "<body>",
    ...bodyParts,
    "</body>",
    "</html>",
  ].join("\n");
}
