import {
  buildArtifactThemeCss as buildCoreThemeCss,
  compileDataMarkdown,
  DEFAULT_PALETTE_ID,
  type ProvenanceMap as CoreProvenanceMap,
  type ThemeSpec,
} from "@tock/artifacts";
import {
  compileArtifactHtml as compileRuntimeHtml,
  type ArtifactKind as RuntimeArtifactKind,
  type ProvenanceMap as RuntimeProvenanceMap,
} from "@tock/artifact-runtime";
import type { ArtifactTheme, ArtifactThemePatch } from "@tock/protocol";
import { escapeHtml } from "../lib/text.js";

export const DEFAULT_ARTIFACT_PALETTE = DEFAULT_PALETTE_ID;

export function resolveArtifactTheme(
  patch?: ArtifactThemePatch | Partial<ArtifactTheme> | null,
  base?: ArtifactTheme | null,
): ArtifactTheme {
  const prev: Record<string, unknown> = {
    palette: DEFAULT_ARTIFACT_PALETTE,
    mode: "auto",
    density: "comfortable",
    ...base,
  };
  if (patch) {
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) continue;
      if (value === null) {
        delete prev[key];
      } else if (key === "customVars" && typeof value === "object" && !Array.isArray(value)) {
        prev.customVars = {
          ...(prev.customVars as Record<string, string> | undefined),
          ...(value as Record<string, string>),
        };
      } else {
        prev[key] = value;
      }
    }
  }
  const palette = typeof prev.palette === "string" && prev.palette.trim()
    ? prev.palette.trim().toLowerCase()
    : DEFAULT_ARTIFACT_PALETTE;
  return {
    ...(prev as unknown as ArtifactTheme),
    palette,
  };
}

function sanitizeCssValue(value: string): string {
  return value.replace(/[;{}<>]/g, "").trim();
}

function toCoreThemeSpec(theme: ArtifactTheme): ThemeSpec {
  const palette = theme.palette || DEFAULT_ARTIFACT_PALETTE;
  return {
    designSystem: "default",
    palette,
    pageColor: "default",
    font: "default",
    corners: theme.radius ? Number.parseInt(theme.radius, 10) || 8 : 8,
    textSize: theme.density === "compact" ? "sm" : theme.density === "spacious" ? "lg" : "md",
  };
}

export function buildArtifactThemeCss(theme: ArtifactTheme): string {
  const coreCss = buildCoreThemeCss(toCoreThemeSpec(theme));
  const overrides: string[] = [];
  if (theme.background) overrides.push(`--art-bg:${sanitizeCssValue(theme.background)};--artifact-bg:${sanitizeCssValue(theme.background)}`);
  if (theme.surface) overrides.push(`--art-surface:${sanitizeCssValue(theme.surface)};--artifact-surface:${sanitizeCssValue(theme.surface)}`);
  if (theme.foreground) overrides.push(`--art-text:${sanitizeCssValue(theme.foreground)};--artifact-fg:${sanitizeCssValue(theme.foreground)}`);
  if (theme.accent) overrides.push(`--art-accent:${sanitizeCssValue(theme.accent)};--artifact-accent:${sanitizeCssValue(theme.accent)}`);
  if (theme.radius) overrides.push(`--art-radius:${sanitizeCssValue(theme.radius)};--artifact-radius:${sanitizeCssValue(theme.radius)}`);
  if (theme.fontSans) overrides.push(`--art-font-sans:${sanitizeCssValue(theme.fontSans)};--artifact-font-sans:${sanitizeCssValue(theme.fontSans)}`);
  if (theme.fontMono) overrides.push(`--art-font-mono:${sanitizeCssValue(theme.fontMono)};--artifact-font-mono:${sanitizeCssValue(theme.fontMono)}`);
  if (theme.customVars) {
    for (const [key, val] of Object.entries(theme.customVars)) {
      if (/^--[a-z0-9-]+$/i.test(key)) {
        overrides.push(`${key}:${sanitizeCssValue(val)}`);
      }
    }
  }
  const compatAliases = [
    `:root{--artifact-bg:var(--art-bg);--artifact-surface:var(--art-surface);--artifact-fg:var(--art-text);--artifact-fg-muted:var(--art-muted);--artifact-border:var(--art-border);--artifact-accent:var(--art-accent);--artifact-radius:var(--art-radius);--artifact-font-sans:var(--art-font-sans);--artifact-font-mono:var(--art-font-mono);--artifact-chart-1:var(--art-chart-1);--artifact-chart-2:var(--art-chart-2);--artifact-chart-3:var(--art-chart-3);--artifact-chart-4:var(--art-chart-4);--artifact-chart-5:var(--art-chart-5);--artifact-pad:${theme.density === "compact" ? "14px" : theme.density === "spacious" ? "32px" : "22px"};${overrides.join(";")}}`,
    `html,body{max-width:100%;overflow-x:hidden}`,
    `main.tock-artifact{width:100%;max-width:960px;min-width:0;margin:0 auto;padding:var(--artifact-pad);overflow-x:hidden}`,
    `.tock-artifact-header{margin-bottom:20px;padding-bottom:14px;border-bottom:1px solid var(--art-border)}`,
    `.tock-artifact-header h1{margin:0;font-size:1.5rem;letter-spacing:-0.02em;overflow-wrap:anywhere}`,
    `.tock-artifact-meta{margin-top:4px;font-size:0.8125rem;color:var(--art-muted)}`,
    `.tock-card{min-width:0;max-width:100%;overflow-x:auto;background:var(--art-surface);border:1px solid var(--art-border);border-radius:var(--art-radius);padding:16px;margin-bottom:16px}`,
    `.tock-table{width:100%;border-collapse:collapse;font-size:0.875rem}`,
    `.tock-table th,.tock-table td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--art-border)}`,
    `.tock-table th{color:var(--art-muted);font-weight:600;font-size:0.75rem;text-transform:uppercase;letter-spacing:0.04em}`,
    `.tock-kpi-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(160px,100%),1fr));gap:12px;margin-bottom:16px}`,
    `.tock-kpi{background:var(--art-surface);border:1px solid var(--art-border);border-radius:var(--art-radius);padding:14px}`,
    `.tock-kpi-label{font-size:0.75rem;color:var(--art-muted)}`,
    `.tock-kpi-value{margin-top:4px;font-size:1.35rem;font-weight:700;color:var(--art-accent)}`,
  ].join("\n");

  return `${coreCss}\n${compatAliases}`;
}

function buildProvenanceFromData(data: Record<string, unknown>): {
  readonly core: CoreProvenanceMap;
  readonly runtime: RuntimeProvenanceMap;
} {
  const core: Record<string, CoreProvenanceMap[string]> = {};
  const runtime: Record<string, RuntimeProvenanceMap[string]> = {};
  const now = Date.now();
  for (const [key, value] of Object.entries(data)) {
    let rows: readonly Record<string, unknown>[];
    if (Array.isArray(value) && value.every((r) => r && typeof r === "object" && !Array.isArray(r))) {
      rows = value as Record<string, unknown>[];
    } else if (value && typeof value === "object" && !Array.isArray(value)) {
      rows = [value as Record<string, unknown>];
    } else {
      rows = [{ value }];
    }
    const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))];
    core[key] = {
      id: key,
      name: key,
      kind: "formula",
      rows,
      columns,
      rowCount: rows.length,
      hash: "",
      updatedAt: now,
      durationMs: 0,
      cached: false,
    };
    runtime[key] = {
      columns,
      rows,
      updatedAt: now,
    };
  }
  return { core, runtime };
}

function renderDataSection(data: Record<string, unknown>): string {
  const entries = Object.entries(data);
  if (entries.length === 0) return "";
  const scalars: Array<[string, string]> = [];
  const blocks: string[] = [];

  for (const [key, value] of entries) {
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      scalars.push([key, String(value)]);
      continue;
    }
    if (Array.isArray(value) && value.length > 0 && value.every((r) => r && typeof r === "object" && !Array.isArray(r))) {
      const rows = value as Record<string, unknown>[];
      const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
      const head = cols.map((c) => `<th>${escapeHtml(c)}</th>`).join("");
      const body = rows
        .map((r) => `<tr>${cols.map((c) => `<td>${escapeHtml(String(r[c] ?? ""))}</td>`).join("")}</tr>`)
        .join("");
      blocks.push(
        `<section class="tock-card"><h2>${escapeHtml(key)}</h2><table class="tock-table"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></section>`,
      );
      continue;
    }
    blocks.push(
      `<section class="tock-card"><h2>${escapeHtml(key)}</h2><pre><code>${escapeHtml(JSON.stringify(value, null, 2))}</code></pre></section>`,
    );
  }

  const kpiHtml =
    scalars.length > 0
      ? `<div class="tock-kpi-grid">${scalars
          .map(
            ([label, val]) =>
              `<div class="tock-kpi"><div class="tock-kpi-label">${escapeHtml(label)}</div><div class="tock-kpi-value">${escapeHtml(val)}</div></div>`,
          )
          .join("")}</div>`
      : "";
  return `${kpiHtml}${blocks.join("\n")}`;
}

function toRuntimeKind(kind: string): RuntimeArtifactKind {
  if (kind === "data" || kind === "dashboard") return "data";
  if (kind === "markdown" || kind === "document") return "markdown";
  return "page";
}

function mergeInlineSourcesAndData(manifest: Record<string, unknown>): Record<string, unknown> {
  const merged: Record<string, unknown> = {};
  if (Array.isArray(manifest.sources)) {
    for (const src of manifest.sources) {
      if (src && typeof src === "object" && !Array.isArray(src)) {
        const rec = src as Record<string, unknown>;
        if (typeof rec.id === "string" && rec.id && rec.kind === "inline" && rec.data !== undefined) {
          merged[rec.id] = rec.data;
        }
      }
    }
  }
  if (manifest.data && typeof manifest.data === "object" && !Array.isArray(manifest.data)) {
    Object.assign(merged, manifest.data as Record<string, unknown>);
  }
  return merged;
}

export function validateArtifactBindings(
  html: string,
  data: Record<string, unknown>,
): string[] {
  const warnings: string[] = [];
  const referenced = new Map<string, number>();
  const re = /<(?:art-val|art-kpi|art-chart|art-table)\b[^>]*\bsource=["']([^"']+)["']/gi;
  for (const m of html.matchAll(re)) {
    const id = m[1]?.trim();
    if (id) referenced.set(id, (referenced.get(id) ?? 0) + 1);
  }
  for (const [id, count] of referenced) {
    const raw = data[id];
    if (raw === undefined) {
      warnings.push(`${count} element(s) reference source "${id}", which is missing from resolved data.`);
    } else if (Array.isArray(raw) && raw.length === 0) {
      warnings.push(`${count} element(s) reference source "${id}", which resolved to 0 rows.`);
    } else if (raw && typeof raw === "object" && Array.isArray((raw as { rows?: unknown }).rows) && (raw as { rows: unknown[] }).rows.length === 0) {
      warnings.push(`${count} element(s) reference source "${id}", which resolved to 0 rows.`);
    }
  }
  return warnings;
}

export function compileArtifactHtml(input: {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly kind: string;
  readonly format: string;
  readonly theme: ArtifactTheme;
  readonly manifest: Record<string, unknown>;
}): string {
  const theme = resolveArtifactTheme(input.theme);
  const css = buildArtifactThemeCss(theme);
  const safeTitle = escapeHtml(input.title);
  const dataObj = mergeInlineSourcesAndData(input.manifest);
  const embeddedState = JSON.stringify({
    id: input.id,
    slug: input.slug,
    title: input.title,
    kind: input.kind,
    theme,
    data: dataObj,
  }).replace(/</g, "\\u003c");

  const bodyHtml = typeof input.manifest.bodyHtml === "string" ? input.manifest.bodyHtml.trim() : "";
  if (bodyHtml && /<!doctype|<html[\s>]/i.test(bodyHtml)) {
    const provenanceFull = buildProvenanceFromData(dataObj);
    const provenanceJson = JSON.stringify(provenanceFull.runtime).replace(/</g, "\\u003c");
    const headMatch = /<head(?:\s[^>]*)?>/i.exec(bodyHtml);
    if (headMatch) {
      const at = headMatch.index + headMatch[0].length;
      return `${bodyHtml.slice(0, at)}<style id="tock-artifact-theme">${css}</style><script data-art-data>window.__TOCK_DATA__=${provenanceJson};</script><script>window.__TOCK_ARTIFACT__=${embeddedState};</script>${bodyHtml.slice(at)}`;
    }
    return `<!doctype html><html data-artifact-palette="${escapeHtml(theme.palette)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${safeTitle}</title><style id="tock-artifact-theme">${css}</style><script data-art-data>window.__TOCK_DATA__=${provenanceJson};</script><script>window.__TOCK_ARTIFACT__=${embeddedState};</script></head><body>${bodyHtml}</body></html>`;
  }

  const provenance = buildProvenanceFromData(dataObj);
  const markdown = typeof input.manifest.markdown === "string" ? input.manifest.markdown : "";
  const sections: string[] = [];
  if (bodyHtml) {
    sections.push(bodyHtml);
  }
  if (markdown) {
    const compiledMd = compileDataMarkdown(markdown, provenance.core);
    sections.push(`<article class="tock-card">${compiledMd.html}</article>`);
  }
  const dataHtml = renderDataSection(dataObj);
  if (dataHtml && !bodyHtml) {
    sections.push(dataHtml);
  }
  if (sections.length === 0) {
    sections.push(`<div class="tock-card"><p>${safeTitle}</p></div>`);
  }

  const hasOwnHeader = /<(?:header|h1)\b/i.test(bodyHtml);
  const hostHeader = hasOwnHeader
    ? ""
    : `<header class="tock-artifact-header"><h1>${safeTitle}</h1><div class="tock-artifact-meta">${escapeHtml(input.kind)} · ${escapeHtml(theme.palette)}</div></header>`;
  const mainBody = `<main class="tock-artifact" data-artifact-palette="${escapeHtml(theme.palette)}">${hostHeader}${sections.join("\n")}</main>`;

  return compileRuntimeHtml({
    title: input.title,
    kind: toRuntimeKind(input.kind),
    bodyHtml: mainBody,
    themeCss: css,
    customScript: `window.__TOCK_ARTIFACT__=${embeddedState};`,
    provenance: provenance.runtime,
    appearance: theme.mode === "light" ? "light" : "dark",
    includeEchartsCdn: bodyHtml.includes("<art-chart") || markdown.includes("<art-chart"),
  });
}
