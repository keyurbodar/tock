import {
  createTable,
  getCoreRowModel,
  getFilteredRowModel,
  getSortedRowModel,
  type ColumnDef,
  type ColumnFiltersState,
  type FilterFn,
  type Row,
  type SortingState,
  type Table,
  type TableState,
  type Updater,
} from "@tanstack/table-core";
import { createParts, formatNumber, type NumberFormat } from "@ui-sdk/web";

export const SUNSET_DARK_PALETTE = [
  "oklch(0.75 0.183 55.934)",
  "oklch(0.712 0.194 13.428)",
  "oklch(0.879 0.169 91.605)",
  "oklch(0.714 0.203 305.504)",
  "oklch(0.899 0.061 343.231)",
] as const;

export const defineArtifactParts = createParts;

export const ARTIFACT_RUNTIME_CSS = `
@layer art-base {
  :root {
    --art-bg: oklch(0.145 0.006 48);
    --art-surface: oklch(0.185 0.008 48);
    --art-surface-muted: oklch(0.225 0.009 48);
    --art-fg: oklch(0.955 0.008 75);
    --art-fg-muted: oklch(0.72 0.015 62);
    --art-border: oklch(0.285 0.012 48);
    --art-border-strong: oklch(0.38 0.016 50);
    --art-accent: oklch(0.75 0.183 55.934);
    --art-accent-fg: oklch(0.145 0.006 48);
    --art-ring: oklch(0.75 0.183 55.934);
    --art-positive: oklch(0.76 0.15 152);
    --art-negative: oklch(0.712 0.194 13.428);
    --art-warning: oklch(0.879 0.169 91.605);
    --art-chart-1: oklch(0.75 0.183 55.934);
    --art-chart-2: oklch(0.712 0.194 13.428);
    --art-chart-3: oklch(0.879 0.169 91.605);
    --art-chart-4: oklch(0.714 0.203 305.504);
    --art-chart-5: oklch(0.899 0.061 343.231);
    --art-radius: 10px;
    --art-radius-sm: 6px;
    --art-font-sans: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
    --art-font-mono: ui-monospace, "SFMono-Regular", Menlo, Monaco, Consolas, monospace;
    --art-shadow-sm: 0 1px 2px oklch(0 0 0 / 0.24);
    --art-shadow-md: 0 8px 24px oklch(0 0 0 / 0.34);
    --art-transition-fast: 140ms cubic-bezier(0.2, 0.8, 0.2, 1);
    --art-transition-base: 220ms cubic-bezier(0.2, 0.8, 0.2, 1);
    color-scheme: dark;
  }

  :root[data-art-appearance="light"] {
    --art-bg: oklch(0.985 0.004 75);
    --art-surface: oklch(1 0 0);
    --art-surface-muted: oklch(0.955 0.006 72);
    --art-fg: oklch(0.2 0.01 48);
    --art-fg-muted: oklch(0.48 0.014 54);
    --art-border: oklch(0.89 0.008 65);
    --art-border-strong: oklch(0.78 0.014 60);
    --art-accent: oklch(0.62 0.185 48);
    --art-accent-fg: oklch(0.99 0.003 75);
    --art-ring: oklch(0.62 0.185 48);
    --art-positive: oklch(0.54 0.155 152);
    --art-negative: oklch(0.58 0.2 18);
    --art-warning: oklch(0.68 0.16 82);
    --art-shadow-sm: 0 1px 2px oklch(0.2 0.01 48 / 0.06);
    --art-shadow-md: 0 8px 24px oklch(0.2 0.01 48 / 0.12);
    color-scheme: light;
  }

  *, *::before, *::after {
    box-sizing: border-box;
  }

  :where(html) {
    -webkit-text-size-adjust: 100%;
    max-width: 100%;
    overflow-x: hidden;
  }

  :where(body) {
    margin: 0;
    padding: 0;
    max-width: 100%;
    overflow-x: hidden;
    background: var(--art-bg);
    color: var(--art-fg);
    font-family: var(--art-font-sans);
    font-size: 14px;
    line-height: 1.55;
    -webkit-font-smoothing: antialiased;
    text-rendering: optimizeLegibility;
    transition: background-color var(--art-transition-base), color var(--art-transition-base);
  }

  :where(h1, h2, h3, h4) {
    margin: 0 0 0.5em;
    line-height: 1.25;
    letter-spacing: -0.02em;
    font-weight: 600;
    color: var(--art-fg);
  }

  :where(h1) { font-size: clamp(1.35rem, 2.6vw, 1.85rem); }
  :where(h2) { font-size: clamp(1.12rem, 2vw, 1.38rem); }
  :where(h3) { font-size: 1rem; }

  :where(p) {
    margin: 0 0 0.85em;
  }

  :where(code, pre) {
    font-family: var(--art-font-mono);
  }

  :where(art-val) {
    display: inline;
    font-variant-numeric: tabular-nums;
    font-weight: 500;
    transition: background-color var(--art-transition-fast), color var(--art-transition-fast);
  }

  :where(art-kpi) {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 16px;
    background: var(--art-surface);
    border: 1px solid var(--art-border);
    border-radius: var(--art-radius);
    box-shadow: var(--art-shadow-sm);
    transition: border-color var(--art-transition-fast), background-color var(--art-transition-base);
  }

  :where(.kiko-card art-chart, .tock-card art-chart, .card art-chart, [data-card] art-chart) {
    background: transparent;
    border: none;
    padding: 0;
    box-shadow: none;
  }

  :where(art-kpi .art-kpi-label) {
    font-size: 12px;
    font-weight: 500;
    color: var(--art-fg-muted);
    letter-spacing: 0.01em;
  }

  :where(art-kpi .art-kpi-row) {
    display: flex;
    align-items: baseline;
    gap: 10px;
    flex-wrap: wrap;
  }

  :where(art-kpi .art-kpi-value) {
    font-size: clamp(1.35rem, 2.8vw, 1.85rem);
    font-weight: 650;
    line-height: 1.15;
    letter-spacing: -0.025em;
    font-variant-numeric: tabular-nums;
    color: var(--art-fg);
  }

  :where(art-kpi .art-kpi-delta) {
    font-size: 12px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    padding: 2px 7px;
    border-radius: 999px;
    background: var(--art-surface-muted);
    color: var(--art-fg-muted);
  }

  :where(art-kpi .art-kpi-delta[data-trend="up"]) {
    color: var(--art-positive);
  }

  :where(art-kpi .art-kpi-delta[data-trend="down"]) {
    color: var(--art-negative);
  }

  :where(art-kpi .art-kpi-subtitle) {
    font-size: 12px;
    color: var(--art-fg-muted);
  }

  :where(art-chart) {
    display: block;
    min-width: 0;
    max-width: 100%;
    overflow: hidden;
    background: var(--art-surface);
    border: 1px solid var(--art-border);
    border-radius: var(--art-radius);
    padding: 14px 16px;
    box-shadow: var(--art-shadow-sm);
    transition: border-color var(--art-transition-fast), background-color var(--art-transition-base);
  }

  :where(.kiko-card art-chart, .tock-card art-chart, .card art-chart, [data-card] art-chart) {
    background: transparent;
    border: none;
    padding: 0;
    box-shadow: none;
  }

  :where(art-chart .art-chart-title) {
    font-size: 13px;
    font-weight: 600;
    color: var(--art-fg);
    margin-bottom: 10px;
  }

  :where(art-chart .art-chart-stage) {
    width: 100%;
    min-width: 0;
    max-width: 100%;
    overflow: hidden;
    position: relative;
  }

  :where(art-chart .art-chart-empty) {
    display: flex;
    align-items: center;
    justify-content: center;
    height: 100%;
    color: var(--art-fg-muted);
    font-size: 13px;
  }

  :where(art-table) {
    display: block;
    background: var(--art-surface);
    border: 1px solid var(--art-border);
    border-radius: var(--art-radius);
    overflow: hidden;
    box-shadow: var(--art-shadow-sm);
    transition: border-color var(--art-transition-fast), background-color var(--art-transition-base);
  }

  :where(art-table .art-table-toolbar) {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 10px 12px;
    border-bottom: 1px solid var(--art-border);
  }

  :where(art-table .art-table-search) {
    flex: 1;
    max-width: 280px;
    padding: 6px 10px;
    font-size: 13px;
    font-family: inherit;
    color: var(--art-fg);
    background: var(--art-bg);
    border: 1px solid var(--art-border);
    border-radius: var(--art-radius-sm);
    outline: none;
    transition: border-color var(--art-transition-fast);
  }

  :where(art-table .art-table-search:focus) {
    border-color: var(--art-ring);
  }

  :where(art-table .art-table-count) {
    font-size: 12px;
    color: var(--art-fg-muted);
    font-variant-numeric: tabular-nums;
  }

  :where(art-table .art-table-scroll) {
    width: 100%;
    overflow-x: auto;
  }

  :where(art-table table) {
    width: 100%;
    border-collapse: collapse;
    font-size: 13px;
  }

  :where(art-table th) {
    text-align: left;
    font-weight: 600;
    font-size: 12px;
    color: var(--art-fg-muted);
    padding: 9px 12px;
    border-bottom: 1px solid var(--art-border);
    background: var(--art-surface-muted);
    white-space: nowrap;
    user-select: none;
  }

  :where(art-table th[data-sortable="true"]) {
    cursor: pointer;
  }

  :where(art-table th[data-sortable="true"]:hover) {
    color: var(--art-fg);
  }

  :where(art-table td) {
    padding: 8px 12px;
    border-bottom: 1px solid var(--art-border);
    color: var(--art-fg);
    vertical-align: middle;
  }

  :where(art-table tbody tr:last-child td) {
    border-bottom: none;
  }

  :where(art-table tbody tr:hover td) {
    background: color-mix(in oklab, var(--art-accent) 6%, transparent);
  }

  :where(art-table td[data-numeric="true"], art-table th[data-numeric="true"]) {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  :where(art-table .art-table-empty) {
    padding: 20px 12px;
    text-align: center;
    color: var(--art-fg-muted);
  }
}

[data-art-mode="inspect"] [data-art-source] {
  text-decoration-line: underline;
  text-decoration-style: dotted;
  text-decoration-color: var(--art-accent);
  text-underline-offset: 3px;
  cursor: help;
  border-radius: 3px;
  transition: background-color var(--art-transition-fast), outline-color var(--art-transition-fast);
}

[data-art-mode="inspect"] [data-art-source]:hover {
  background: color-mix(in oklab, var(--art-accent) 16%, transparent);
}

[data-art-mode="select"] {
  user-select: text;
  cursor: crosshair;
}

:root.art-animations-paused *,
:root.art-animations-paused *::before,
:root.art-animations-paused *::after {
  animation-play-state: paused !important;
  transition-duration: 0.01ms !important;
}

[data-art-highlighted="true"],
.art-highlight-ring {
  outline: 2px solid var(--art-ring) !important;
  outline-offset: 2px;
  border-radius: 4px;
  background: color-mix(in oklab, var(--art-accent) 14%, transparent);
  transition: outline-color var(--art-transition-fast), background-color var(--art-transition-fast);
}

.art-hover-overlay,
.art-pinned-overlay {
  position: fixed;
  z-index: 2147483635;
  pointer-events: none;
  border-radius: 4px;
  opacity: 0;
  transition: opacity var(--art-transition-fast), top 60ms linear, left 60ms linear, width 60ms linear, height 60ms linear;
}

.art-hover-overlay {
  border: 1.5px dashed var(--art-accent);
  background: color-mix(in oklab, var(--art-accent) 8%, transparent);
}

.art-pinned-overlay {
  z-index: 2147483636;
  border: 2px solid var(--art-ring);
  background: color-mix(in oklab, var(--art-accent) 12%, transparent);
}

.art-hover-overlay[data-visible="true"],
.art-pinned-overlay[data-visible="true"] {
  opacity: 1;
}

.art-hover-badge {
  position: fixed;
  z-index: 2147483637;
  pointer-events: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: min(320px, calc(100vw - 16px));
  padding: 2px 7px;
  border: 1px solid var(--art-border-strong);
  border-radius: 6px;
  background: var(--art-surface);
  color: var(--art-fg);
  font-family: var(--art-font-mono);
  font-size: 11px;
  font-weight: 500;
  line-height: 1.3;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  box-shadow: var(--art-shadow-sm);
  opacity: 0;
  transition: opacity var(--art-transition-fast);
}

.art-hover-badge[data-visible="true"] {
  opacity: 1;
}

.art-picker-bar {
  position: fixed;
  right: 12px;
  bottom: 12px;
  z-index: 2147483639;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border: 1px solid var(--art-border-strong);
  border-radius: 999px;
  background: color-mix(in oklab, var(--art-surface) 92%, transparent);
  backdrop-filter: blur(8px);
  box-shadow: var(--art-shadow-md);
  font-family: var(--art-font-sans);
}

.art-picker-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 26px;
  min-width: 26px;
  padding: 0 8px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--art-fg-muted);
  font-family: inherit;
  font-size: 11px;
  font-weight: 600;
  line-height: 1;
  cursor: pointer;
  transition: background-color var(--art-transition-fast), color var(--art-transition-fast);
}

.art-picker-btn:hover {
  background: var(--art-surface-muted);
  color: var(--art-fg);
}

.art-picker-btn[data-active="true"] {
  background: var(--art-accent);
  color: var(--art-accent-fg);
}

.art-picker-btn:focus-visible {
  outline: 2px solid var(--art-ring);
  outline-offset: 1px;
}

.art-picker-sep {
  width: 1px;
  height: 14px;
  background: var(--art-border);
  margin: 0 2px;
}

.art-ask-kiko {
  position: fixed;
  z-index: 2147483640;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border: 1px solid var(--art-border-strong);
  border-radius: 999px;
  background: var(--art-accent);
  color: var(--art-accent-fg);
  font-family: var(--art-font-sans);
  font-size: 12px;
  font-weight: 600;
  line-height: 1;
  cursor: pointer;
  box-shadow: var(--art-shadow-md);
  opacity: 0;
  transform: translateY(4px) scale(0.96);
  pointer-events: none;
  transition: opacity var(--art-transition-fast), transform var(--art-transition-fast);
}

.art-ask-kiko[data-visible="true"] {
  opacity: 1;
  transform: translateY(0) scale(1);
  pointer-events: auto;
}

.art-ask-kiko:hover {
  filter: brightness(1.06);
}

.art-ask-kiko:focus-visible {
  outline: 2px solid var(--art-ring);
  outline-offset: 2px;
}

@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    transition-duration: 0.01ms !important;
    animation-duration: 0.01ms !important;
  }
}
`.trim();

export const ARTIFACT_RUNTIME_SCRIPT = `
(() => {
  if (window.__KIKO_ARTIFACT_RUNTIME_LOADED__) return;
  window.__KIKO_ARTIFACT_RUNTIME_LOADED__ = true;

  const root = document.documentElement;
  // Legacy fallback: HTML generated before the rename seeds window.__TOCK_DATA__.
  window.__KIKO_DATA__ = window.__KIKO_DATA__ && typeof window.__KIKO_DATA__ === "object"
    ? window.__KIKO_DATA__
    : window.__TOCK_DATA__ && typeof window.__TOCK_DATA__ === "object"
      ? window.__TOCK_DATA__
      : {};

  const dataSubscribers = new Set();
  const themeSubscribers = new Set();
  const echartsInstances = new Set();

  function postToHost(payload) {
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage(payload, "*");
      }
    } catch (_) {
      // Standalone mode without host frame.
    }
  }

  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function getCssVar(name, fallback) {
    const value = getComputedStyle(root).getPropertyValue(name).trim();
    return value || fallback;
  }

  function getChartPalette() {
    return [
      getCssVar("--art-chart-1", "oklch(0.75 0.183 55.934)"),
      getCssVar("--art-chart-2", "oklch(0.712 0.194 13.428)"),
      getCssVar("--art-chart-3", "oklch(0.879 0.169 91.605)"),
      getCssVar("--art-chart-4", "oklch(0.714 0.203 305.504)"),
      getCssVar("--art-chart-5", "oklch(0.899 0.061 343.231)"),
    ];
  }

  function formatValue(value, format, fallback) {
    const empty = fallback != null ? fallback : "\\u2014";
    if (value === null || value === undefined || value === "") return empty;
    if (typeof value === "number" && Number.isFinite(value)) {
      if (!format) return new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value);
      const spec = String(format).trim();
      if (spec === "currency" || spec.startsWith("currency:")) {
        const rawCode = spec.includes(":") ? String(spec.split(":")[1] || "").trim().toUpperCase() : "USD";
        const currency = /^[A-Z]{3}$/.test(rawCode) ? rawCode : "USD";
        try {
          return new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: 2 }).format(value);
        } catch (_) {
          return new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(value);
        }
      }
      if (spec === "percent") {
        return new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 }).format(value);
      }
      if (spec === "compact") {
        return new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(value);
      }
      if (spec === "integer") {
        return new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(value);
      }
      if (spec.startsWith("decimal:")) {
        const parsedDigits = Number.parseInt(spec.split(":")[1] || "2", 10);
        const digits = Number.isFinite(parsedDigits) ? Math.max(0, Math.min(8, parsedDigits)) : 2;
        return new Intl.NumberFormat(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
      }
      if (spec === "number") {
        return new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value);
      }
    }
    return String(value);
  }

  function normalizeTable(raw) {
    if (!raw) return { columns: [], rows: [] };
    if (Array.isArray(raw)) {
      const rows = raw.filter((r) => r && typeof r === "object");
      const cols = rows.length > 0 ? Array.from(new Set(rows.flatMap((r) => Object.keys(r)))) : [];
      return { columns: cols, rows };
    }
    if (typeof raw === "object" && Array.isArray(raw.rows)) {
      const rows = raw.rows;
      const cols = Array.isArray(raw.columns) && raw.columns.length > 0
        ? raw.columns
        : (rows[0] && typeof rows[0] === "object" ? Object.keys(rows[0]) : []);
      return { columns: cols, rows };
    }
    if (typeof raw === "object") {
      return { columns: Object.keys(raw), rows: [raw] };
    }
    return { columns: ["value"], rows: [{ value: raw }] };
  }

  function lookupCell(sourceId, rowIndex, colName) {
    if (!sourceId || !colName) return undefined;
    const raw = window.__KIKO_DATA__[sourceId];
    if (!raw) return undefined;
    const table = normalizeTable(raw);
    if (!Array.isArray(table.rows) || table.rows.length === 0) return undefined;
    const idx = Number.isFinite(rowIndex) ? rowIndex : 0;
    const row = table.rows[idx];
    if (!row || typeof row !== "object") return undefined;
    return row[colName];
  }

  function notifyDataUpdate() {
    for (const fn of dataSubscribers) {
      try { fn(); } catch (_) {}
    }
    scheduleResizeReport();
  }

  function applyTheme(vars, appearance) {
    if (vars && typeof vars === "object") {
      for (const [key, val] of Object.entries(vars)) {
        if (typeof key === "string" && key.startsWith("--") && typeof val === "string") {
          root.style.setProperty(key, val);
        }
      }
    }
    if (appearance === "dark" || appearance === "light") {
      root.dataset.artAppearance = appearance;
      root.dataset.theme = appearance;
      if (root.classList && typeof root.classList.toggle === "function") {
        root.classList.toggle("light", appearance === "light");
      }
      root.style.colorScheme = appearance;
    }
    for (const fn of themeSubscribers) {
      try { fn(); } catch (_) {}
    }
    rethemeEcharts();
  }

  function rethemeEcharts() {
    const palette = getChartPalette();
    const fg = getCssVar("--art-fg", "#f4f2ee");
    const muted = getCssVar("--art-fg-muted", "#a8a29e");
    const border = getCssVar("--art-border", "#333");
    const surface = getCssVar("--art-surface", "#1c1917");
    for (const inst of echartsInstances) {
      if (!inst || typeof inst.setOption !== "function") continue;
      try {
        inst.setOption({
          color: palette,
          textStyle: { color: fg },
          tooltip: {
            backgroundColor: surface,
            borderColor: border,
            textStyle: { color: fg },
          },
          legend: { textStyle: { color: muted } },
        });
      } catch (_) {}
    }
  }

  function buildEchartsOption(el, table) {
    const chartType = (el.getAttribute("type") || "bar").toLowerCase();
    const rows = Array.isArray(table.rows) ? table.rows : [];
    const columns = Array.isArray(table.columns) && table.columns.length > 0
      ? table.columns
      : (rows[0] ? Object.keys(rows[0]) : []);
    const xCol = el.getAttribute("x") || columns[0] || "";
    const yAttr = el.getAttribute("y");
    const yCols = yAttr
      ? yAttr.split(",").map((s) => s.trim()).filter(Boolean)
      : columns.filter((c) => c !== xCol).slice(0, 5);

    const palette = getChartPalette();
    const fg = getCssVar("--art-fg", "#f4f2ee");
    const muted = getCssVar("--art-fg-muted", "#a8a29e");
    const border = getCssVar("--art-border", "#333");
    const surface = getCssVar("--art-surface", "#1c1917");

    if (chartType === "pie") {
      const valueCol = yCols[0] || columns[1] || xCol;
      return {
        color: palette,
        backgroundColor: "transparent",
        textStyle: { color: fg },
        tooltip: { trigger: "item", backgroundColor: surface, borderColor: border, textStyle: { color: fg } },
        legend: { bottom: 0, textStyle: { color: muted } },
        series: [{
          type: "pie",
          radius: ["42%", "70%"],
          itemStyle: { borderRadius: 6, borderColor: surface, borderWidth: 2 },
          label: { color: fg },
          data: rows.map((row, idx) => ({
            name: String(row[xCol] ?? ("Item " + (idx + 1))),
            value: Math.max(0, Number(row[valueCol]) || 0),
            __rowIndex: idx,
            __col: valueCol,
          })),
        }],
      };
    }

    const categories = rows.map((row) => String(row[xCol] ?? ""));
    const series = yCols.map((col) => {
      const base = {
        name: col,
        type: chartType === "area" ? "line" : chartType,
        data: rows.map((row, idx) => ({
          value: Number(row[col]) || 0,
          __rowIndex: idx,
          __col: col,
        })),
      };
      if (chartType === "area") {
        base.areaStyle = { opacity: 0.22 };
        base.smooth = true;
      } else if (chartType === "line") {
        base.smooth = true;
      } else if (chartType === "bar") {
        base.itemStyle = { borderRadius: [4, 4, 0, 0] };
      }
      return base;
    });

    return {
      color: palette,
      backgroundColor: "transparent",
      textStyle: { color: fg },
      tooltip: { trigger: "axis", backgroundColor: surface, borderColor: border, textStyle: { color: fg } },
      legend: yCols.length > 1 ? { top: 0, textStyle: { color: muted } } : undefined,
      grid: { left: 44, right: 16, top: yCols.length > 1 ? 34 : 16, bottom: 28, containLabel: true },
      xAxis: {
        type: "category",
        data: categories,
        axisLine: { lineStyle: { color: border } },
        axisLabel: { color: muted },
      },
      yAxis: {
        type: "value",
        splitLine: { lineStyle: { color: border, type: "dashed" } },
        axisLabel: { color: muted },
      },
      series,
    };
  }

  function renderSvgFallbackChart(stage, el, table, heightPx) {
    const rows = Array.isArray(table.rows) ? table.rows : [];
    const sourceId = el.getAttribute("source") || "";
    if (rows.length === 0) {
      stage.innerHTML = '<div class="art-chart-empty">No data' + (sourceId ? ' for "' + escapeHtml(sourceId) + '"' : "") + "</div>";
      return;
    }
    const chartType = (el.getAttribute("type") || "bar").toLowerCase();
    const columns = Array.isArray(table.columns) && table.columns.length > 0
      ? table.columns
      : Object.keys(rows[0] || {});
    const xCol = el.getAttribute("x") || columns[0] || "";
    const yAttr = el.getAttribute("y");
    const yCols = yAttr
      ? yAttr.split(",").map((s) => s.trim()).filter(Boolean)
      : [columns.find((c) => c !== xCol) || xCol];
    const width = Math.max(240, Math.min(560, stage.clientWidth || 420));
    const height = Math.max(120, heightPx);
    const padL = 40;
    const padR = 16;
    const padT = 16;
    const padB = 28;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;
    const labelAttr = escapeHtml(el.getAttribute("title") || sourceId || "Chart");

    if (chartType === "pie" || chartType === "donut") {
      const yCol = yCols[0] || xCol;
      const vals = rows.map((r) => Math.max(0, Number(r[yCol]) || 0));
      const total = vals.reduce((a, b) => a + b, 0) || 1;
      const cx = width / 2;
      const cy = height / 2;
      const rOuter = Math.min(plotW, plotH) * 0.44;
      const rInner = chartType === "donut" ? rOuter * 0.56 : 0;
      let angle = -Math.PI / 2;
      const slices = rows.map((row, idx) => {
        const val = vals[idx];
        const sweep = (val / total) * Math.PI * 2;
        const a0 = angle;
        const a1 = angle + sweep;
        angle = a1;
        const large = sweep > Math.PI ? 1 : 0;
        // A 100% slice spans the full circle: a single SVG arc from a point
        // back to itself renders nothing, so split it into two half arcs.
        if (val > 0 && sweep >= Math.PI * 2 - 1e-6) {
          const fullAttrs = 'fill="var(--art-chart-' + ((idx % 5) + 1) + ')" data-art-source="' + escapeHtml(sourceId) + '" data-art-row="' + idx + '" data-art-col="' + escapeHtml(yCol) + '"><title>' + escapeHtml(String(row[xCol] ?? "")) + ": " + escapeHtml(String(val)) + "</title>";
          if (rInner > 0) {
            const fullD = "M" + (cx - rOuter).toFixed(1) + " " + cy.toFixed(1) +
              " A" + rOuter.toFixed(1) + " " + rOuter.toFixed(1) + " 0 1 1 " + (cx + rOuter).toFixed(1) + " " + cy.toFixed(1) +
              " A" + rOuter.toFixed(1) + " " + rOuter.toFixed(1) + " 0 1 1 " + (cx - rOuter).toFixed(1) + " " + cy.toFixed(1) + " Z" +
              " M" + (cx - rInner).toFixed(1) + " " + cy.toFixed(1) +
              " A" + rInner.toFixed(1) + " " + rInner.toFixed(1) + " 0 1 0 " + (cx + rInner).toFixed(1) + " " + cy.toFixed(1) +
              " A" + rInner.toFixed(1) + " " + rInner.toFixed(1) + " 0 1 0 " + (cx - rInner).toFixed(1) + " " + cy.toFixed(1) + " Z";
            return '<path d="' + fullD + '" fill-rule="evenodd" ' + fullAttrs + "</path>";
          }
          return '<circle cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="' + rOuter.toFixed(1) + '" ' + fullAttrs + "</circle>";
        }
        const x0 = cx + Math.cos(a0) * rOuter;
        const y0 = cy + Math.sin(a0) * rOuter;
        const x1 = cx + Math.cos(a1) * rOuter;
        const y1 = cy + Math.sin(a1) * rOuter;
        let d;
        if (rInner > 0) {
          const ix0 = cx + Math.cos(a1) * rInner;
          const iy0 = cy + Math.sin(a1) * rInner;
          const ix1 = cx + Math.cos(a0) * rInner;
          const iy1 = cy + Math.sin(a0) * rInner;
          d = "M" + x0.toFixed(1) + " " + y0.toFixed(1) + " A" + rOuter.toFixed(1) + " " + rOuter.toFixed(1) + " 0 " + large + " 1 " + x1.toFixed(1) + " " + y1.toFixed(1) +
            " L" + ix0.toFixed(1) + " " + iy0.toFixed(1) + " A" + rInner.toFixed(1) + " " + rInner.toFixed(1) + " 0 " + large + " 0 " + ix1.toFixed(1) + " " + iy1.toFixed(1) + " Z";
        } else {
          d = "M" + cx.toFixed(1) + " " + cy.toFixed(1) + " L" + x0.toFixed(1) + " " + y0.toFixed(1) +
            " A" + rOuter.toFixed(1) + " " + rOuter.toFixed(1) + " 0 " + large + " 1 " + x1.toFixed(1) + " " + y1.toFixed(1) + " Z";
        }
        return '<path d="' + d + '" fill="var(--art-chart-' + ((idx % 5) + 1) + ')" data-art-source="' + escapeHtml(sourceId) + '" data-art-row="' + idx + '" data-art-col="' + escapeHtml(yCol) + '"><title>' + escapeHtml(String(row[xCol] ?? "")) + ": " + escapeHtml(String(val)) + "</title></path>";
      }).join("");
      stage.innerHTML = '<svg viewBox="0 0 ' + width + " " + height + '" width="100%" height="' + height + '" role="img" aria-label="' + labelAttr + '">' + slices + "</svg>";
      return;
    }

    const allVals = yCols.flatMap((col) => rows.map((r) => Number(r[col]) || 0));
    // Signed domain so negative values render below the zero line.
    const domainMax = Math.max(1, ...allVals);
    const domainMin = Math.min(0, ...allVals);
    const domainSpan = domainMax - domainMin || 1;
    const yForValue = (v) => padT + plotH * (1 - (v - domainMin) / domainSpan);
    const zeroY = yForValue(0);
    const xLabels = rows.map((row, idx) => {
      const step = rows.length > 1 ? plotW / (rows.length - 1) : 0;
      const cx = chartType === "line" || chartType === "area"
        ? padL + idx * step
        : padL + (idx + 0.5) * (plotW / Math.max(1, rows.length));
      if (rows.length > 10 && idx % Math.ceil(rows.length / 8) !== 0 && idx !== rows.length - 1) return "";
      return '<text x="' + cx.toFixed(1) + '" y="' + (height - 8) + '" text-anchor="middle" font-size="11" fill="var(--art-fg-muted)">' + escapeHtml(String(row[xCol] ?? "")).slice(0, 12) + "</text>";
    }).join("");

    let body = "";
    if (chartType === "line" || chartType === "area") {
      const step = rows.length > 1 ? plotW / (rows.length - 1) : 0;
      body = yCols.map((col, sIdx) => {
        const colorVar = "var(--art-chart-" + ((sIdx % 5) + 1) + ")";
        const pts = rows.map((row, idx) => {
          const val = Number(row[col]) || 0;
          const x = padL + idx * step;
          const y = yForValue(val);
          return { x, y, val, idx };
        });
        const poly = pts.map((p) => p.x.toFixed(1) + "," + p.y.toFixed(1)).join(" ");
        const areaPath = chartType === "area" && pts.length > 1
          ? '<polygon points="' + padL + "," + zeroY.toFixed(1) + " " + poly + " " + pts[pts.length - 1].x.toFixed(1) + "," + zeroY.toFixed(1) + '" fill="' + colorVar + '" fill-opacity="0.18" />'
          : "";
        const linePath = '<polyline fill="none" stroke="' + colorVar + '" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" points="' + poly + '" />';
        const dots = pts.map((p) =>
          '<circle cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="3" fill="' + colorVar + '" data-art-source="' + escapeHtml(sourceId) + '" data-art-row="' + p.idx + '" data-art-col="' + escapeHtml(col) + '"><title>' + escapeHtml(String(rows[p.idx][xCol] ?? "")) + " · " + escapeHtml(col) + ": " + escapeHtml(String(p.val)) + "</title></circle>"
        ).join("");
        return areaPath + linePath + dots;
      }).join("");
    } else {
      const groupW = plotW / Math.max(1, rows.length);
      const innerPad = Math.min(8, groupW * 0.16);
      const barW = Math.max(4, (groupW - innerPad) / Math.max(1, yCols.length));
      body = rows.map((row, idx) => {
        const gx = padL + idx * groupW + innerPad / 2;
        return yCols.map((col, sIdx) => {
          const val = Number(row[col]) || 0;
          const valY = yForValue(val);
          const barH = Math.max(2, Math.abs(valY - zeroY));
          const x = gx + sIdx * barW;
          const y = val >= 0 ? valY : zeroY;
          const colorVar = "var(--art-chart-" + (((yCols.length > 1 ? sIdx : idx) % 5) + 1) + ")";
          return '<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + Math.max(2, barW - 2).toFixed(1) + '" height="' + barH.toFixed(1) + '" rx="3" fill="' + colorVar + '" data-art-source="' + escapeHtml(sourceId) + '" data-art-row="' + idx + '" data-art-col="' + escapeHtml(col) + '"><title>' + escapeHtml(String(row[xCol] ?? "")) + " · " + escapeHtml(col) + ": " + escapeHtml(String(val)) + "</title></rect>";
        }).join("");
      }).join("");
    }

    stage.innerHTML =
      '<svg viewBox="0 0 ' + width + " " + height + '" width="100%" height="' + height +
      '" role="img" aria-label="' + labelAttr + '">' +
      '<line x1="' + padL + '" y1="' + zeroY.toFixed(1) + '" x2="' + (width - padR) + '" y2="' + zeroY.toFixed(1) +
      '" stroke="var(--art-border)" stroke-width="1" />' +
      body + xLabels + "</svg>";
  }

  if (!customElements.get("art-val")) {
    class ArtValElement extends HTMLElement {
      static get observedAttributes() { return ["source", "col", "field", "row", "format", "fallback"]; }
      constructor() {
        super();
        this._render = () => this.render();
      }
      connectedCallback() {
        dataSubscribers.add(this._render);
        this.render();
      }
      disconnectedCallback() {
        dataSubscribers.delete(this._render);
      }
      attributeChangedCallback() {
        this.render();
      }
      render() {
        const source = this.getAttribute("source") || "";
        const col = this.getAttribute("col") || this.getAttribute("field") || "";
        const row = Number.parseInt(this.getAttribute("row") || "0", 10) || 0;
        const format = this.getAttribute("format") || undefined;
        const fallback = this.getAttribute("fallback") || "\\u2014";
        const raw = lookupCell(source, row, col);
        const formatted = formatValue(raw, format, fallback);
        if (source) this.setAttribute("data-art-source", source);
        this.setAttribute("data-art-row", String(row));
        if (col) this.setAttribute("data-art-col", col);
        this.textContent = formatted;
      }
    }
    customElements.define("art-val", ArtValElement);
  }

  if (!customElements.get("art-kpi")) {
    class ArtKpiElement extends HTMLElement {
      static get observedAttributes() {
        return ["label", "source", "col", "field", "row", "format", "delta", "delta-source", "delta-col", "delta-row", "delta-format", "trend", "subtitle", "caption"];
      }
      constructor() {
        super();
        this._render = () => this.render();
      }
      connectedCallback() {
        dataSubscribers.add(this._render);
        this.render();
      }
      disconnectedCallback() {
        dataSubscribers.delete(this._render);
      }
      attributeChangedCallback() {
        this.render();
      }
      render() {
        const label = this.getAttribute("label") || "";
        const source = this.getAttribute("source") || "";
        const col = this.getAttribute("col") || this.getAttribute("field") || "";
        const row = Number.parseInt(this.getAttribute("row") || "0", 10) || 0;
        const format = this.getAttribute("format") || undefined;
        const raw = source && col ? lookupCell(source, row, col) : this.getAttribute("value");
        const formatted = formatValue(raw, format, "\\u2014");

        const deltaSource = this.getAttribute("delta-source") || source;
        const deltaCol = this.getAttribute("delta-col") || "";
        const deltaRow = Number.parseInt(this.getAttribute("delta-row") || String(row), 10) || 0;
        const deltaFormat = this.getAttribute("delta-format") || undefined;
        const deltaRaw = deltaCol ? lookupCell(deltaSource, deltaRow, deltaCol) : this.getAttribute("delta");
        const hasDelta = deltaRaw !== null && deltaRaw !== undefined && deltaRaw !== "";
        const deltaText = hasDelta ? formatValue(deltaRaw, deltaFormat, "") : "";
        let trend = this.getAttribute("trend") || "";
        if (!trend && typeof deltaRaw === "number") {
          trend = deltaRaw > 0 ? "up" : deltaRaw < 0 ? "down" : "neutral";
        }
        const subtitle = this.getAttribute("subtitle") || this.getAttribute("caption") || "";

        this.innerHTML =
          (label ? '<div class="art-kpi-label">' + escapeHtml(label) + "</div>" : "") +
          '<div class="art-kpi-row">' +
            '<span class="art-kpi-value"' +
            (source ? ' data-art-source="' + escapeHtml(source) + '" data-art-row="' + row + '" data-art-col="' + escapeHtml(col) + '"' : "") +
            ">" + escapeHtml(formatted) + "</span>" +
            (hasDelta ? '<span class="art-kpi-delta" data-trend="' + escapeHtml(trend || "neutral") + '"' +
              (deltaCol && deltaSource ? ' data-art-source="' + escapeHtml(deltaSource) + '" data-art-row="' + deltaRow + '" data-art-col="' + escapeHtml(deltaCol) + '"' : "") +
              ">" + escapeHtml(deltaText) + "</span>" : "") +
          "</div>" +
          (subtitle ? '<div class="art-kpi-subtitle">' + escapeHtml(subtitle) + "</div>" : "");
      }
    }
    customElements.define("art-kpi", ArtKpiElement);
  }

  if (!customElements.get("art-chart")) {
    class ArtChartElement extends HTMLElement {
      static get observedAttributes() { return ["source", "type", "x", "y", "title", "height", "option"]; }
      constructor() {
        super();
        this._chart = null;
        this._ro = null;
        this._render = () => this.render();
      }
      connectedCallback() {
        dataSubscribers.add(this._render);
        themeSubscribers.add(this._render);
        this.render();
      }
      disconnectedCallback() {
        dataSubscribers.delete(this._render);
        themeSubscribers.delete(this._render);
        if (this._ro) { this._ro.disconnect(); this._ro = null; }
        if (this._chart) {
          echartsInstances.delete(this._chart);
          try { this._chart.dispose(); } catch (_) {}
          this._chart = null;
        }
      }
      attributeChangedCallback() {
        this.render();
      }
      render() {
        const sourceId = this.getAttribute("source") || "";
        const title = this.getAttribute("title") || "";
        const heightPx = Math.max(120, Number.parseInt(this.getAttribute("height") || "280", 10) || 280);
        const table = normalizeTable(window.__KIKO_DATA__[sourceId]);

        let stage = this.querySelector(".art-chart-stage");
        if (!stage) {
          this.innerHTML =
            (title ? '<div class="art-chart-title">' + escapeHtml(title) + "</div>" : "") +
            '<div class="art-chart-stage"></div>';
          stage = this.querySelector(".art-chart-stage");
        } else {
          const titleEl = this.querySelector(".art-chart-title");
          if (title && titleEl) titleEl.textContent = title;
        }
        if (!stage) return;
        stage.style.height = heightPx + "px";

        if (!table.rows || table.rows.length === 0) {
          runtimeWarnings += 1;
          if (this._chart) {
            echartsInstances.delete(this._chart);
            try { this._chart.dispose(); } catch (_) {}
            this._chart = null;
          }
          stage.innerHTML = '<div class="art-chart-empty">No data' + (sourceId ? ' for "' + escapeHtml(sourceId) + '"' : "") + "</div>";
          return;
        }

        const echartsLib = window.echarts;
        if (echartsLib && typeof echartsLib.init === "function") {
          if (!this._chart) {
            this._chart = echartsLib.init(stage, undefined, { renderer: "svg" });
            echartsInstances.add(this._chart);
            this._chart.on("click", (params) => {
              if (root.dataset.artMode !== "inspect") return;
              const dataItem = params && params.data && typeof params.data === "object" ? params.data : {};
              const row = typeof dataItem.__rowIndex === "number" ? dataItem.__rowIndex : (params.dataIndex || 0);
              const col = typeof dataItem.__col === "string" ? dataItem.__col : (params.seriesName || "");
              const value = typeof dataItem.value !== "undefined" ? dataItem.value : params.value;
              postToHost({
                type: "artifact:inspect",
                source: sourceId,
                row,
                col,
                value,
                formatted: formatValue(value),
              });
            });
            if (typeof ResizeObserver !== "undefined") {
              this._ro = new ResizeObserver(() => {
                try { this._chart && this._chart.resize(); } catch (_) {}
              });
              this._ro.observe(stage);
            }
          }
          let option = buildEchartsOption(this, table);
          const optionAttr = this.getAttribute("option");
          if (optionAttr) {
            try {
              option = Object.assign({}, option, JSON.parse(optionAttr));
            } catch (_) {}
          }
          this._chart.setOption(option, true);
        } else {
          renderSvgFallbackChart(stage, this, table, heightPx);
        }
      }
    }
    customElements.define("art-chart", ArtChartElement);
  }

  if (!customElements.get("art-table")) {
    class ArtTableElement extends HTMLElement {
      static get observedAttributes() { return ["source", "columns", "searchable", "sortable", "limit", "empty-text"]; }
      constructor() {
        super();
        this._sortCol = null;
        this._sortDir = "asc";
        this._filter = "";
        this._render = () => this.render();
      }
      connectedCallback() {
        dataSubscribers.add(this._render);
        this.render();
      }
      disconnectedCallback() {
        dataSubscribers.delete(this._render);
      }
      attributeChangedCallback() {
        this.render();
      }
      render() {
        const sourceId = this.getAttribute("source") || "";
        const table = normalizeTable(window.__KIKO_DATA__[sourceId]);
        const rawRows = table && Array.isArray(table.rows) ? table.rows : [];
        const colsAttr = this.getAttribute("columns");
        const columns = colsAttr
          ? colsAttr.split(",").map((c) => c.trim()).filter(Boolean)
          : (table && Array.isArray(table.columns) && table.columns.length > 0
            ? table.columns
            : (rawRows[0] ? Object.keys(rawRows[0]) : []));
        const searchable = this.hasAttribute("searchable") && this.getAttribute("searchable") !== "false";
        const sortable = this.getAttribute("sortable") !== "false";
        const limit = Number.parseInt(this.getAttribute("limit") || "0", 10) || 0;
        const emptyText = this.getAttribute("empty-text") || "No matching rows";

        let indexed = rawRows.map((row, index) => ({ row, index }));
        const q = this._filter.trim().toLowerCase();
        if (q) {
          indexed = indexed.filter(({ row }) =>
            columns.some((col) => {
              const v = row[col];
              return v !== null && v !== undefined && String(v).toLowerCase().includes(q);
            })
          );
        }
        if (this._sortCol && columns.includes(this._sortCol)) {
          const col = this._sortCol;
          const dir = this._sortDir === "desc" ? -1 : 1;
          indexed.sort((a, b) => {
            const va = a.row[col];
            const vb = b.row[col];
            if (va === vb) return 0;
            if (va === null || va === undefined) return 1;
            if (vb === null || vb === undefined) return -1;
            if (typeof va === "number" && typeof vb === "number") return (va - vb) * dir;
            return String(va).localeCompare(String(vb), undefined, { numeric: true }) * dir;
          });
        }
        const visible = limit > 0 ? indexed.slice(0, limit) : indexed;
        const numericCols = new Set(
          columns.filter((col) => rawRows.some((r) => typeof r[col] === "number"))
        );

        const toolbar = searchable
          ? '<div class="art-table-toolbar">' +
              '<input class="art-table-search" type="search" placeholder="Filter rows..." value="' + escapeHtml(this._filter) + '" aria-label="Filter table rows" />' +
              '<span class="art-table-count">' + visible.length + " / " + rawRows.length + "</span>" +
            "</div>"
          : "";

        const thead = "<thead><tr>" + columns.map((col) => {
          const isSorted = this._sortCol === col;
          const indicator = isSorted ? (this._sortDir === "asc" ? " \\u2191" : " \\u2193") : "";
          return '<th data-col="' + escapeHtml(col) + '" data-sortable="' + (sortable ? "true" : "false") +
            '" data-numeric="' + (numericCols.has(col) ? "true" : "false") + '">' +
            escapeHtml(col) + indicator + "</th>";
        }).join("") + "</tr></thead>";

        const tbody = visible.length === 0
          ? '<tbody><tr><td class="art-table-empty" colspan="' + Math.max(1, columns.length) + '">' + escapeHtml(emptyText) + "</td></tr></tbody>"
          : "<tbody>" + visible.map(({ row, index }) =>
              "<tr>" + columns.map((col) => {
                const rawVal = row[col];
                const isNum = typeof rawVal === "number";
                return '<td data-art-source="' + escapeHtml(sourceId) + '" data-art-row="' + index +
                  '" data-art-col="' + escapeHtml(col) + '" data-numeric="' + (isNum ? "true" : "false") + '">' +
                  escapeHtml(formatValue(rawVal)) + "</td>";
              }).join("") + "</tr>"
            ).join("") + "</tbody>";

        this.innerHTML = toolbar + '<div class="art-table-scroll"><table>' + thead + tbody + "</table></div>";

        const input = this.querySelector(".art-table-search");
        if (input) {
          input.addEventListener("input", (event) => {
            const target = event.target;
            this._filter = target && typeof target.value === "string" ? target.value : "";
            const pos = target && typeof target.selectionStart === "number" ? target.selectionStart : this._filter.length;
            this.render();
            const nextInput = this.querySelector(".art-table-search");
            if (nextInput) {
              nextInput.focus();
              try { nextInput.setSelectionRange(pos, pos); } catch (_) {}
            }
          });
        }
        if (sortable) {
          for (const th of this.querySelectorAll("th[data-col]")) {
            th.addEventListener("click", () => {
              const col = th.getAttribute("data-col");
              if (!col) return;
              if (this._sortCol === col) {
                if (this._sortDir === "asc") {
                  this._sortDir = "desc";
                } else {
                  this._sortCol = null;
                  this._sortDir = "asc";
                }
              } else {
                this._sortCol = col;
                this._sortDir = "asc";
              }
              this.render();
            });
          }
        }
      }
    }
    customElements.define("art-table", ArtTableElement);
  }

  let askButton = null;
  let hoverOverlay = null;
  let pinnedOverlay = null;
  let hoverBadge = null;
  let pickerBar = null;
  let pendingAgentPayload = null;
  let pinnedElement = null;
  let animationsPaused = false;
  let selectionTimer = null;
  let runtimeWarnings = 0;
  let runtimeFailures = 0;

  window.addEventListener("error", () => {
    runtimeFailures += 1;
  });
  window.addEventListener("unhandledrejection", () => {
    runtimeFailures += 1;
  });

  function isElementNode(node) {
    if (!node || typeof node !== "object") return false;
    if (typeof Element !== "undefined") return node instanceof Element;
    return node.nodeType === 1 || typeof node.tagName === "string";
  }

  function isRuntimeUiElement(el) {
    if (!el || typeof el.closest !== "function") return false;
    return Boolean(
      el.closest(".art-ask-kiko, .art-picker-bar, .art-hover-overlay, .art-pinned-overlay, .art-hover-badge")
    );
  }

  function currentMode() {
    const m = root && root.dataset ? root.dataset.artMode : "view";
    return m === "inspect" || m === "select" ? m : "view";
  }

  function cssIdentEscape(value) {
    const str = String(value || "");
    if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
      return CSS.escape(str);
    }
    return str.replace(/([^a-zA-Z0-9_-])/g, "\\\\$1");
  }

  function getClassNames(el) {
    if (!el) return [];
    const list = el.classList && typeof el.classList[Symbol.iterator] === "function"
      ? Array.from(el.classList)
      : (typeof el.className === "string" ? el.className.split(/\\s+/) : []);
    return list.filter((cls) =>
      cls &&
      !cls.startsWith("art-highlight") &&
      !cls.startsWith("art-animations-") &&
      !cls.startsWith("art-ask-") &&
      !cls.startsWith("art-hover-") &&
      !cls.startsWith("art-pinned-") &&
      !cls.startsWith("art-picker-")
    );
  }

  function getSameTagIndex(el) {
    const parent = el && el.parentElement;
    if (!parent || !parent.children) return { index: 1, count: 1 };
    const tag = String(el.tagName || "").toLowerCase();
    let count = 0;
    let index = 1;
    for (const child of Array.from(parent.children)) {
      if (String(child.tagName || "").toLowerCase() === tag) {
        count += 1;
        if (child === el) index = count;
      }
    }
    return { index, count };
  }

  function computeSelector(el) {
    if (!isElementNode(el)) return "";
    const parts = [];
    let node = el;
    let depth = 0;
    while (node && isElementNode(node) && depth < 5) {
      const tag = String(node.tagName || "").toLowerCase();
      if (!tag || tag === "html" || tag === "body") {
        if (parts.length === 0 && tag) parts.unshift(tag);
        break;
      }
      const id = typeof node.id === "string" ? node.id.trim() : "";
      if (id && !id.startsWith("art-runtime-")) {
        parts.unshift("#" + cssIdentEscape(id));
        break;
      }
      const source = typeof node.getAttribute === "function" ? node.getAttribute("data-art-source") : null;
      if (source) {
        let seg = tag + '[data-art-source="' + source.replace(/"/g, '\\\\"') + '"]';
        const col = node.getAttribute("data-art-col");
        if (col) seg += '[data-art-col="' + col.replace(/"/g, '\\\\"') + '"]';
        const row = node.getAttribute("data-art-row");
        if (row !== null && row !== "") seg += '[data-art-row="' + row.replace(/"/g, '\\\\"') + '"]';
        parts.unshift(seg);
        break;
      }
      let seg = tag;
      const classes = getClassNames(node).slice(0, 2);
      if (classes.length > 0) {
        seg += classes.map((c) => "." + cssIdentEscape(c)).join("");
      }
      const sib = getSameTagIndex(node);
      if (sib.count > 1 && classes.length === 0) {
        seg += ":nth-of-type(" + sib.index + ")";
      } else if (sib.count > 1 && depth === 0) {
        seg += ":nth-of-type(" + sib.index + ")";
      }
      parts.unshift(seg);
      node = node.parentElement;
      depth += 1;
    }
    return parts.join(" > ");
  }

  function collectSources(el) {
    const found = new Set();
    if (!isElementNode(el)) return [];
    let cur = el;
    while (cur && isElementNode(cur)) {
      const s = typeof cur.getAttribute === "function" ? cur.getAttribute("data-art-source") : null;
      if (s) found.add(s);
      cur = cur.parentElement;
    }
    if (typeof el.querySelectorAll === "function") {
      for (const child of Array.from(el.querySelectorAll("[data-art-source]"))) {
        const s = typeof child.getAttribute === "function" ? child.getAttribute("data-art-source") : null;
        if (s) found.add(s);
      }
    }
    return Array.from(found);
  }

  function getScrollPosition() {
    const scrollY = typeof window.scrollY === "number" ? window.scrollY : (root && root.scrollTop ? root.scrollTop : 0);
    const viewH = typeof window.innerHeight === "number" ? window.innerHeight : 0;
    const bodyH = document.body && typeof document.body.scrollHeight === "number" ? document.body.scrollHeight : 0;
    const rootH = root && typeof root.scrollHeight === "number" ? root.scrollHeight : 0;
    const totalH = Math.max(bodyH, rootH);
    const maxScroll = totalH - viewH;
    if (maxScroll <= 24 || scrollY <= 24) return "top";
    if (scrollY >= maxScroll - 24) return "bottom";
    return "middle";
  }

  function readArtifactMeta() {
    const raw = window.__KIKO_ARTIFACT__ && typeof window.__KIKO_ARTIFACT__ === "object"
      ? window.__KIKO_ARTIFACT__
      : window.__TOCK_ARTIFACT__ && typeof window.__TOCK_ARTIFACT__ === "object"
        ? window.__TOCK_ARTIFACT__
        : {};
    const theme = raw.theme && typeof raw.theme === "object" ? raw.theme : null;
    const designSystem =
      (theme && typeof theme.palette === "string" && theme.palette) ||
      (theme && typeof theme.name === "string" && theme.name) ||
      (typeof raw.designSystem === "string" && raw.designSystem) ||
      (root && root.dataset && (root.dataset.artifactPalette || root.dataset.artTheme)) ||
      undefined;
    return {
      artifactId: typeof raw.id === "string" && raw.id ? raw.id : (typeof raw.artifactId === "string" && raw.artifactId ? raw.artifactId : undefined),
      slug: typeof raw.slug === "string" && raw.slug ? raw.slug : undefined,
      title: typeof raw.title === "string" && raw.title ? raw.title : (document.title || "Artifact"),
      kind: typeof raw.kind === "string" && raw.kind ? raw.kind : ((root && root.dataset && root.dataset.artKind) || "page"),
      version: typeof raw.version === "number" && Number.isFinite(raw.version) ? raw.version : undefined,
      writeTo: typeof raw.writeTo === "string" && raw.writeTo ? raw.writeTo : undefined,
      dirty: Boolean(raw.dirty),
      designSystem,
      warnings: typeof raw.warnings === "number" && Number.isFinite(raw.warnings) ? Math.max(0, raw.warnings) : 0,
      failures: typeof raw.failures === "number" && Number.isFinite(raw.failures) ? Math.max(0, raw.failures) : 0,
    };
  }

  function buildPageData(opts) {
    const meta = readArtifactMeta();
    const payload = {
      title: meta.title,
      kind: meta.kind,
      selectionKind: opts.selectionKind,
      pageContext: {
        mode: currentMode(),
        dirty: meta.dirty,
        scrollPosition: getScrollPosition(),
        warnings: runtimeWarnings + meta.warnings,
        failures: runtimeFailures + meta.failures,
      },
    };
    if (opts.element && typeof opts.element.getBoundingClientRect === "function") {
      const b = opts.element.getBoundingClientRect();
      payload.box = { w: Math.round(b.width), h: Math.round(b.height) };
      payload.visible = b.width > 0 && b.height > 0;
      payload.childCount = opts.element.children ? opts.element.children.length : 0;
    }
    if (meta.artifactId) payload.artifactId = meta.artifactId;
    if (meta.slug) payload.slug = meta.slug;
    if (typeof meta.version === "number") payload.version = meta.version;
    if (meta.writeTo) payload.writeTo = meta.writeTo;
    if (meta.designSystem) payload.pageContext.designSystem = meta.designSystem;
    if (opts.selector) payload.selector = opts.selector;
    if (opts.text) payload.text = opts.text;
    if (Array.isArray(opts.sources) && opts.sources.length > 0) payload.sources = opts.sources;
    return payload;
  }

  function buildElementLabel(el) {
    if (!isElementNode(el)) return "";
    const tag = String(el.tagName || "el").toLowerCase();
    const id = typeof el.id === "string" && el.id ? "#" + el.id : "";
    const src = typeof el.getAttribute === "function" ? el.getAttribute("data-art-source") : "";
    const col = typeof el.getAttribute === "function" ? el.getAttribute("data-art-col") : "";
    if (src) return tag + " \\u00b7 " + src + (col ? "." + col : "");
    if (id) return tag + id;
    const cls = getClassNames(el)[0];
    return cls ? tag + "." + cls : tag;
  }

  function positionBoxOverlay(box, rect) {
    if (!box || !box.style || !rect) return;
    box.style.top = Math.max(0, rect.top) + "px";
    box.style.left = Math.max(0, rect.left) + "px";
    box.style.width = Math.max(0, rect.width) + "px";
    box.style.height = Math.max(0, rect.height) + "px";
    if (box.dataset) box.dataset.visible = "true";
  }

  function ensureHoverElements() {
    if (!document.body || typeof document.body.appendChild !== "function") return null;
    if (!hoverOverlay) {
      hoverOverlay = document.createElement("div");
      hoverOverlay.className = "art-hover-overlay";
      document.body.appendChild(hoverOverlay);
    }
    if (!hoverBadge) {
      hoverBadge = document.createElement("div");
      hoverBadge.className = "art-hover-badge";
      document.body.appendChild(hoverBadge);
    }
    return { overlay: hoverOverlay, badge: hoverBadge };
  }

  function hideHoverOverlay() {
    if (hoverOverlay && hoverOverlay.dataset) hoverOverlay.dataset.visible = "false";
    if (hoverBadge && hoverBadge.dataset) hoverBadge.dataset.visible = "false";
  }

  function ensurePinnedOverlay() {
    if (!document.body || typeof document.body.appendChild !== "function") return null;
    if (!pinnedOverlay) {
      pinnedOverlay = document.createElement("div");
      pinnedOverlay.className = "art-pinned-overlay";
      document.body.appendChild(pinnedOverlay);
    }
    return pinnedOverlay;
  }

  function clearPinnedElement() {
    pinnedElement = null;
    if (pinnedOverlay && pinnedOverlay.dataset) pinnedOverlay.dataset.visible = "false";
  }

  function ensureAskButton() {
    if (askButton) return askButton;
    askButton = document.createElement("button");
    askButton.type = "button";
    askButton.className = "art-ask-kiko";
    askButton.textContent = "Ask Kiko";
    askButton.addEventListener("mousedown", (event) => {
      event.preventDefault();
    });
    askButton.addEventListener("click", (event) => {
      event.stopPropagation();
      if (pendingAgentPayload) {
        postToHost(pendingAgentPayload);
      }
      hideAskButton();
      clearPinnedElement();
    });
    if (document.body && typeof document.body.appendChild === "function") {
      document.body.appendChild(askButton);
    }
    return askButton;
  }

  function showAskButtonAt(rect, payload) {
    const btn = ensureAskButton();
    pendingAgentPayload = payload;
    const viewH = typeof window.innerHeight === "number" ? window.innerHeight : 800;
    const viewW = typeof window.innerWidth === "number" ? window.innerWidth : 1200;
    const top = Math.max(8, Math.min(viewH - 40, rect.top - 38));
    const left = Math.max(8, Math.min(viewW - 110, rect.left + rect.width / 2 - 44));
    if (btn.style) {
      btn.style.top = top + "px";
      btn.style.left = left + "px";
    }
    if (btn.dataset) btn.dataset.visible = "true";
  }

  function hideAskButton() {
    pendingAgentPayload = null;
    if (askButton && askButton.dataset) askButton.dataset.visible = "false";
  }

  function updatePickerBarState() {
    if (!pickerBar || typeof pickerBar.querySelectorAll !== "function") return;
    const mode = currentMode();
    for (const btn of Array.from(pickerBar.querySelectorAll(".art-picker-btn"))) {
      const action = btn.getAttribute("data-art-picker-action");
      if (action === "view") {
        btn.dataset.active = mode !== "select" ? "true" : "false";
        btn.setAttribute("aria-pressed", mode !== "select" ? "true" : "false");
      } else if (action === "select") {
        btn.dataset.active = mode === "select" ? "true" : "false";
        btn.setAttribute("aria-pressed", mode === "select" ? "true" : "false");
      } else if (action === "pause") {
        btn.dataset.active = animationsPaused ? "true" : "false";
        btn.setAttribute("aria-pressed", animationsPaused ? "true" : "false");
      }
    }
  }

  function setArtifactMode(mode) {
    if (mode !== "view" && mode !== "inspect" && mode !== "select") return;
    if (root && root.dataset) root.dataset.artMode = mode;
    if (mode !== "select") {
      hideHoverOverlay();
      clearPinnedElement();
    }
    if (mode === "view") {
      hideAskButton();
      clearHighlights();
    }
    updatePickerBarState();
  }

  function togglePauseAnimations() {
    animationsPaused = !animationsPaused;
    if (root && root.classList && typeof root.classList.toggle === "function") {
      root.classList.toggle("art-animations-paused", animationsPaused);
    }
    updatePickerBarState();
    return animationsPaused;
  }

  function ensurePickerBar() {
    if (pickerBar || !document.body || typeof document.body.appendChild !== "function") return;
    const bar = document.createElement("div");
    if (!bar || typeof bar.setAttribute !== "function" || typeof bar.appendChild !== "function") return;
    bar.className = "art-picker-bar";
    bar.setAttribute("role", "toolbar");
    bar.setAttribute("aria-label", "Page interaction mode");

    const makeBtn = (action, label, svgHtml, textLabel) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "art-picker-btn";
      btn.setAttribute("data-art-picker-action", action);
      btn.setAttribute("aria-label", label);
      btn.setAttribute("title", label);
      btn.innerHTML = svgHtml + (textLabel ? "<span>" + textLabel + "</span>" : "");
      return btn;
    };

    const pointerBtn = makeBtn(
      "view",
      "Browse page",
      '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3.5 2.5L12.5 8.2L8.4 9.1L6.6 13L3.5 2.5Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>',
      ""
    );
    pointerBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      setArtifactMode("view");
    });

    const editBtn = makeBtn(
      "select",
      "Pick element to ask Kiko",
      '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><rect x="2.5" y="2.5" width="7" height="7" rx="1.5" stroke="currentColor" stroke-width="1.4" stroke-dasharray="2 1.5"/><path d="M8.5 8.5L13.5 10.6L11.2 11.4L10.4 13.7L8.5 8.5Z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>',
      ""
    );
    editBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      setArtifactMode(currentMode() === "select" ? "view" : "select");
    });

    const sep = document.createElement("span");
    sep.className = "art-picker-sep";
    sep.setAttribute("aria-hidden", "true");

    const pauseBtn = makeBtn(
      "pause",
      "Pause animations",
      '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true"><rect x="3.5" y="3" width="3" height="10" rx="1" fill="currentColor"/><rect x="9.5" y="3" width="3" height="10" rx="1" fill="currentColor"/></svg>',
      ""
    );
    pauseBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      togglePauseAnimations();
    });

    bar.appendChild(pointerBtn);
    bar.appendChild(editBtn);
    bar.appendChild(sep);
    bar.appendChild(pauseBtn);
    document.body.appendChild(bar);
    pickerBar = bar;
    updatePickerBarState();
  }

  function clearHighlights() {
    for (const el of document.querySelectorAll('[data-art-highlighted="true"]')) {
      el.removeAttribute("data-art-highlighted");
    }
  }

  function applyHighlight(msg) {
    clearHighlights();
    if (!msg.source) return;
    const candidates = document.querySelectorAll("[data-art-source]");
    let firstMatch = null;
    for (const el of candidates) {
      if (el.getAttribute("data-art-source") !== msg.source) continue;
      if (typeof msg.row === "number" && String(msg.row) !== el.getAttribute("data-art-row")) continue;
      if (typeof msg.col === "string" && msg.col !== el.getAttribute("data-art-col")) continue;
      el.setAttribute("data-art-highlighted", "true");
      if (!firstMatch) firstMatch = el;
    }
    if (firstMatch && typeof firstMatch.scrollIntoView === "function") {
      firstMatch.scrollIntoView({ block: "nearest" });
    }
  }

  function emitProvenanceInspect(bound) {
    const source = bound.getAttribute("data-art-source") || "";
    const row = Number.parseInt(bound.getAttribute("data-art-row") || "0", 10) || 0;
    const col = bound.getAttribute("data-art-col") || "";
    const value = lookupCell(source, row, col);
    const formatted = (bound.textContent || "").trim();
    postToHost({
      type: "artifact:inspect",
      source,
      row,
      col,
      value,
      formatted,
    });
    return { source, row, col, value, formatted };
  }

  function handleTextSelection() {
    const sel = typeof window.getSelection === "function" ? window.getSelection() : null;
    const selectedText = sel ? sel.toString().trim() : "";
    if (!selectedText || !sel || sel.isCollapsed || sel.rangeCount === 0) {
      if (!pinnedElement) hideAskButton();
      return;
    }
    const anchorEl = sel.anchorNode ? (isElementNode(sel.anchorNode) ? sel.anchorNode : sel.anchorNode.parentElement) : null;
    if (isRuntimeUiElement(anchorEl)) return;
    const range = sel.getRangeAt(0);
    if (!range || typeof range.getBoundingClientRect !== "function") return;
    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;
    const common = range.commonAncestorContainer;
    const containerEl = isElementNode(common) ? common : (common ? common.parentElement : anchorEl);
    if (isRuntimeUiElement(containerEl)) return;
    const selector = computeSelector(containerEl);
    const sources = collectSources(containerEl);
    const pageData = buildPageData({
      selectionKind: "text",
      selector: selector || undefined,
      text: selectedText,
      sources,
      element: containerEl,
    });
    const promptText = "Ask about selected text: " + selectedText;
    showAskButtonAt(rect, {
      type: "artifact:request-agent",
      title: pageData.title,
      selectedText,
      request: promptText,
      prompt: promptText,
      selection: selectedText,
      pageData,
    });
  }

  document.addEventListener("mousemove", (event) => {
    if (currentMode() !== "select") {
      hideHoverOverlay();
      return;
    }
    const target = isElementNode(event.target) ? event.target : null;
    if (!target || target === document.body || target === root || isRuntimeUiElement(target)) {
      hideHoverOverlay();
      return;
    }
    if (typeof target.getBoundingClientRect !== "function") return;
    const rect = target.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      hideHoverOverlay();
      return;
    }
    const ui = ensureHoverElements();
    if (!ui) return;
    positionBoxOverlay(ui.overlay, rect);
    const label = buildElementLabel(target);
    ui.badge.textContent = label;
    const badgeTop = rect.top >= 26 ? rect.top - 24 : Math.min((window.innerHeight || 800) - 26, rect.bottom + 4);
    const badgeLeft = Math.max(8, Math.min((window.innerWidth || 1200) - 180, rect.left));
    ui.badge.style.top = badgeTop + "px";
    ui.badge.style.left = badgeLeft + "px";
    ui.badge.dataset.visible = "true";
  });

  document.addEventListener("mouseleave", () => {
    hideHoverOverlay();
  });

  document.addEventListener("click", (event) => {
    const mode = currentMode();
    const target = isElementNode(event.target) ? event.target : null;
    if (target && isRuntimeUiElement(target)) return;

    const bound = target && typeof target.closest === "function" ? target.closest("[data-art-source]") : null;
    if (mode === "inspect" && bound) {
      const info = emitProvenanceInspect(bound);
      clearHighlights();
      bound.setAttribute("data-art-highlighted", "true");
      const selector = computeSelector(bound);
      const text = info.formatted || String(info.value ?? "");
      const pageData = buildPageData({
        selectionKind: "provenance",
        selector: selector || undefined,
        text,
        sources: info.source ? [info.source] : [],
        element: bound,
      });
      const promptText = "Explain " + info.source + "[" + info.row + "]." + info.col + " (" + text + ")";
      showAskButtonAt(bound.getBoundingClientRect(), {
        type: "artifact:request-agent",
        title: pageData.title,
        selectedText: text,
        request: promptText,
        prompt: promptText,
        selection: text,
        rawData: { source: info.source, row: info.row, col: info.col, value: info.value },
        pageData,
      });
      return;
    }

    if (mode === "select" && target && target !== document.body && target !== root) {
      const sel = typeof window.getSelection === "function" ? window.getSelection() : null;
      if (sel && !sel.isCollapsed && sel.toString().trim()) {
        return;
      }
      if (typeof event.preventDefault === "function") event.preventDefault();
      if (typeof event.stopPropagation === "function") event.stopPropagation();

      pinnedElement = target;
      hideHoverOverlay();
      const rect = typeof target.getBoundingClientRect === "function"
        ? target.getBoundingClientRect()
        : { top: 48, left: 48, width: 120, height: 32, bottom: 80, right: 168 };
      const pinBox = ensurePinnedOverlay();
      if (pinBox) positionBoxOverlay(pinBox, rect);

      if (bound) {
        emitProvenanceInspect(bound);
      }

      const selector = computeSelector(target);
      const sources = collectSources(target);
      const rawText = (typeof target.innerText === "string" ? target.innerText : (target.textContent || "")).trim().replace(/\\s+/g, " ");
      const text = rawText.slice(0, 400);
      const pageData = buildPageData({
        selectionKind: "element",
        selector: selector || undefined,
        text: text || undefined,
        sources,
        element: target,
      });
      const promptText = text ? "Follow up on: " + text : ("Follow up on element: " + (selector || buildElementLabel(target)));
      showAskButtonAt(rect, {
        type: "artifact:request-agent",
        title: pageData.title,
        selectedText: text || selector,
        request: promptText,
        prompt: promptText,
        selection: text || selector,
        pageData,
      });
      return;
    }

    clearPinnedElement();
    const sel = typeof window.getSelection === "function" ? window.getSelection() : null;
    if (!sel || sel.isCollapsed || !sel.toString().trim()) {
      hideAskButton();
    }
  });

  document.addEventListener("mouseup", () => {
    handleTextSelection();
  });

  document.addEventListener("selectionchange", () => {
    if (selectionTimer !== null) clearTimeout(selectionTimer);
    selectionTimer = setTimeout(() => {
      selectionTimer = null;
      handleTextSelection();
    }, 40);
  });

  window.addEventListener("scroll", () => {
    if (pinnedElement && typeof pinnedElement.getBoundingClientRect === "function") {
      const rect = pinnedElement.getBoundingClientRect();
      if (pinnedOverlay) positionBoxOverlay(pinnedOverlay, rect);
      if (pendingAgentPayload) showAskButtonAt(rect, pendingAgentPayload);
    }
  }, { passive: true });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      hideAskButton();
      hideHoverOverlay();
      clearPinnedElement();
      clearHighlights();
    }
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", ensurePickerBar, { once: true });
  } else {
    ensurePickerBar();
  }

  window.addEventListener("message", (event) => {
    const msg = event.data;
    if (!msg || typeof msg !== "object" || typeof msg.type !== "string") return;
    if (msg.type === "artifact:theme") {
      applyTheme(msg.vars, msg.appearance);
    } else if (msg.type === "artifact:data") {
      if (msg.provenance && typeof msg.provenance === "object") {
        window.__KIKO_DATA__ = Object.assign({}, window.__KIKO_DATA__, msg.provenance);
        notifyDataUpdate();
      }
    } else if (msg.type === "artifact:mode") {
      setArtifactMode(msg.mode);
    } else if (msg.type === "artifact:highlight") {
      applyHighlight(msg);
    }
  });

  let readySent = false;
  let lastReportedHeight = -1;
  let resizeRaf = 0;

  function measureHeight() {
    const body = document.body;
    if (!body) return 0;
    return Math.max(0, Math.ceil(Math.max(body.scrollHeight, body.offsetHeight)));
  }

  function reportHeight() {
    resizeRaf = 0;
    const height = measureHeight();
    if (!readySent) {
      readySent = true;
      lastReportedHeight = height;
      postToHost({ type: "artifact:ready", height });
      return;
    }
    if (height !== lastReportedHeight) {
      lastReportedHeight = height;
      postToHost({ type: "artifact:resize", height });
    }
  }

  function scheduleResizeReport() {
    if (resizeRaf) return;
    if (typeof requestAnimationFrame === "function") {
      resizeRaf = requestAnimationFrame(reportHeight);
    } else {
      reportHeight();
    }
  }

  if (typeof ResizeObserver !== "undefined") {
    const observer = new ResizeObserver(() => scheduleResizeReport());
    const startObserving = () => {
      if (document.body) observer.observe(document.body);
      scheduleResizeReport();
    };
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", startObserving, { once: true });
    } else {
      startObserving();
    }
  } else {
    window.addEventListener("load", scheduleResizeReport, { once: true });
  }

  window.kikoArtifact = {
    requestAgent(payload) {
      const p = payload && typeof payload === "object" ? payload : {};
      postToHost({
        type: "artifact:request-agent",
        title: typeof p.title === "string" && p.title ? p.title : (document.title || "Artifact"),
        selectedText: typeof p.selectedText === "string" ? p.selectedText : "",
        request: typeof p.request === "string" ? p.request : "",
        draftPath: typeof p.draftPath === "string" ? p.draftPath : undefined,
        referenceSpec: typeof p.referenceSpec === "string" ? p.referenceSpec : undefined,
        rawData: p.rawData,
        prompt: typeof p.prompt === "string" ? p.prompt : undefined,
        context: typeof p.context === "string" ? p.context : undefined,
        selection: typeof p.selection === "string" ? p.selection : undefined,
        pageData: p.pageData && typeof p.pageData === "object" ? p.pageData : undefined,
      });
    },
    setMode(mode) {
      setArtifactMode(mode);
    },
    togglePauseAnimations() {
      return togglePauseAnimations();
    },
    computeSelector(el) {
      return computeSelector(el);
    },
    buildPageData(opts) {
      return buildPageData(opts || { selectionKind: "element" });
    },
    getData(sourceId) {
      if (typeof sourceId === "string" && sourceId.length > 0) {
        return window.__KIKO_DATA__[sourceId];
      }
      return window.__KIKO_DATA__;
    },
    setTheme(vars, appearance) {
      applyTheme(vars, appearance);
    },
    attachUrl(fileId) {
      const raw = String(fileId || "").trim();
      if (!raw) return "";
      if (raw.startsWith("/api/files/")) return raw;
      return "/api/files/" + encodeURIComponent(raw);
    },
    registerChart(instance) {
      if (instance && typeof instance.setOption === "function") {
        echartsInstances.add(instance);
      }
      return () => echartsInstances.delete(instance);
    },
    onData(listener) {
      if (typeof listener !== "function") return () => {};
      dataSubscribers.add(listener);
      return () => dataSubscribers.delete(listener);
    },
    onTheme(listener) {
      if (typeof listener !== "function") return () => {};
      themeSubscribers.add(listener);
      return () => themeSubscribers.delete(listener);
    },
  };
  // Legacy alias for artifact code written against the pre-rename global.
  window.tockArtifact = window.kikoArtifact;
})();
`.trim();

export interface FormatArtifactValueOptions {
  readonly locale?: string;
  readonly fallback?: string;
}

function resolveNumberFormat(format: string | undefined): NumberFormat {
  if (!format) return { maximumFractionDigits: 2 };
  const spec = format.trim();
  if (spec === "currency" || spec.startsWith("currency:")) {
    const rawCode = spec.includes(":")
      ? String(spec.split(":")[1] ?? "").trim().toUpperCase()
      : "USD";
    const currency = /^[A-Z]{3}$/.test(rawCode) ? rawCode : "USD";
    return { style: "currency", currency, maximumFractionDigits: 2 };
  }
  if (spec === "percent") {
    return { style: "percent", maximumFractionDigits: 1 };
  }
  if (spec === "compact") {
    return { notation: "compact", maximumFractionDigits: 1 };
  }
  if (spec === "integer") {
    return { maximumFractionDigits: 0 };
  }
  if (spec.startsWith("decimal:")) {
    const rawDigits = Number.parseInt(spec.split(":")[1] ?? "2", 10);
    const digits = Number.isFinite(rawDigits) ? Math.max(0, Math.min(8, rawDigits)) : 2;
    return { minimumFractionDigits: digits, maximumFractionDigits: digits };
  }
  return { maximumFractionDigits: 2 };
}

export function formatArtifactValue(
  value: unknown,
  format?: string,
  options: FormatArtifactValueOptions = {},
): string {
  const fallback = options.fallback ?? "—";
  if (value === null || value === undefined || value === "") return fallback;
  if (typeof value === "number" && Number.isFinite(value)) {
    try {
      const formatted = formatNumber(value, options.locale, resolveNumberFormat(format));
      return formatted || fallback;
    } catch {
      try {
        return formatNumber(value, options.locale, { maximumFractionDigits: 2 }) || fallback;
      } catch {
        return String(value);
      }
    }
  }
  return String(value);
}

export type HeadlessColumnInput = string | { readonly id: string; readonly header?: string };

export interface HeadlessTableState {
  readonly sorting?: SortingState;
  readonly columnFilters?: ColumnFiltersState;
  readonly globalFilter?: string;
}

export interface HeadlessTableRow {
  readonly index: number;
  readonly original: Record<string, unknown>;
  readonly values: Record<string, unknown>;
}

export interface HeadlessTableModel {
  readonly table: Table<Record<string, unknown>>;
  readonly columns: readonly { readonly id: string; readonly header: string }[];
  readonly getRows: () => readonly Row<Record<string, unknown>>[];
  readonly getVisibleData: () => readonly HeadlessTableRow[];
  readonly getState: () => {
    readonly sorting: SortingState;
    readonly columnFilters: ColumnFiltersState;
    readonly globalFilter: string;
  };
  readonly setSorting: (updater: Updater<SortingState>) => void;
  readonly setColumnFilters: (updater: Updater<ColumnFiltersState>) => void;
  readonly setGlobalFilter: (filter: string) => void;
  readonly totalRows: number;
}

const caseInsensitiveSubstringFilter: FilterFn<Record<string, unknown>> = (
  row,
  columnId,
  filterValue,
) => {
  const needle = String(filterValue ?? "")
    .trim()
    .toLowerCase();
  if (needle.length === 0) return true;
  const cellValue = row.getValue(columnId);
  if (cellValue === null || cellValue === undefined) return false;
  return String(cellValue).toLowerCase().includes(needle);
};

function isUpdaterFn<T>(updater: Updater<T>): updater is (old: T) => T {
  return typeof updater === "function";
}

function resolveUpdater<T>(updater: Updater<T>, current: T): T {
  return isUpdaterFn(updater) ? updater(current) : updater;
}

export function createHeadlessTableModel(
  columns: readonly HeadlessColumnInput[],
  rows: readonly Record<string, unknown>[],
  initialState: HeadlessTableState = {},
): HeadlessTableModel {
  const normalizedColumns = columns.map((col) =>
    typeof col === "string"
      ? { id: col, header: col }
      : { id: col.id, header: col.header ?? col.id },
  );

  const columnDefs: ColumnDef<Record<string, unknown>, unknown>[] = normalizedColumns.map(
    (col) => ({
      id: col.id,
      header: col.header,
      accessorFn: (row) => row[col.id],
      filterFn: caseInsensitiveSubstringFilter,
    }),
  );

  let sorting: SortingState = initialState.sorting ? [...initialState.sorting] : [];
  let columnFilters: ColumnFiltersState = initialState.columnFilters
    ? [...initialState.columnFilters]
    : [];
  let globalFilter: string = initialState.globalFilter ?? "";

  const data = rows.map((row) => ({ ...row }));

  const buildState = (): Partial<TableState> => ({
    sorting,
    columnFilters,
    globalFilter,
  });

  const table = createTable<Record<string, unknown>>({
    data,
    columns: columnDefs,
    state: buildState(),
    onStateChange: (updater) => {
      const next = resolveUpdater(updater, table.getState());
      sorting = next.sorting;
      columnFilters = next.columnFilters;
      globalFilter = typeof next.globalFilter === "string" ? next.globalFilter : "";
      syncOptions();
    },
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    globalFilterFn: caseInsensitiveSubstringFilter,
    renderFallbackValue: null,
  });

  const syncOptions = () => {
    table.setOptions((prev) => ({
      ...prev,
      state: {
        ...prev.state,
        ...buildState(),
      },
    }));
  };

  syncOptions();

  return {
    table,
    columns: normalizedColumns,
    totalRows: data.length,
    getRows: () => table.getRowModel().rows,
    getVisibleData: () =>
      table.getRowModel().rows.map((row) => {
        const values: Record<string, unknown> = {};
        for (const col of normalizedColumns) {
          values[col.id] = row.getValue(col.id);
        }
        return {
          index: row.index,
          original: row.original,
          values,
        };
      }),
    getState: () => ({
      sorting: [...sorting],
      columnFilters: [...columnFilters],
      globalFilter,
    }),
    setSorting: (updater) => {
      sorting = resolveUpdater(updater, sorting);
      syncOptions();
    },
    setColumnFilters: (updater) => {
      columnFilters = resolveUpdater(updater, columnFilters);
      syncOptions();
    },
    setGlobalFilter: (filter) => {
      globalFilter = filter;
      syncOptions();
    },
  };
}
