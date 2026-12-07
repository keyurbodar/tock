import type { ArtifactAppearance, ArtifactKind, ArtifactMode, ProvenanceMap } from "./bridge";
import { ARTIFACT_RUNTIME_CSS, ARTIFACT_RUNTIME_SCRIPT } from "./elements";

export const DEFAULT_ECHARTS_CDN_URL =
  "https://cdn.jsdelivr.net/npm/echarts@5.6.0/dist/echarts.min.js";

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

export function escapeJsonForHtmlScript(value: unknown): string {
  const json = JSON.stringify(value) ?? "null";
  return json
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export function escapeInlineStyleContent(css: string): string {
  return css.replace(/<\/style/gi, "<\\/style");
}

export function escapeInlineScriptContent(script: string): string {
  return script.replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\!--");
}

export function compileArtifactHtml(options: CompileArtifactOptions): string {
  const appearance: ArtifactAppearance = options.appearance ?? "dark";
  const mode: ArtifactMode = options.mode ?? "view";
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

  headParts.push(`<script data-art-data>window.__TOCK_DATA__ = ${provenanceJson};</script>`);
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
