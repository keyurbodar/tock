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
  }

  :where(body) {
    margin: 0;
    padding: 0;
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
    background: var(--art-surface);
    border: 1px solid var(--art-border);
    border-radius: var(--art-radius);
    padding: 14px 16px;
    box-shadow: var(--art-shadow-sm);
    transition: border-color var(--art-transition-fast), background-color var(--art-transition-base);
  }

  :where(art-chart .art-chart-title) {
    font-size: 13px;
    font-weight: 600;
    color: var(--art-fg);
    margin-bottom: 10px;
  }

  :where(art-chart .art-chart-stage) {
    width: 100%;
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
}

[data-art-highlighted="true"],
.art-highlight-ring {
  outline: 2px solid var(--art-ring) !important;
  outline-offset: 2px;
  border-radius: 4px;
  background: color-mix(in oklab, var(--art-accent) 14%, transparent);
  transition: outline-color var(--art-transition-fast), background-color var(--art-transition-fast);
}

.art-ask-tock {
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

.art-ask-tock[data-visible="true"] {
  opacity: 1;
  transform: translateY(0) scale(1);
  pointer-events: auto;
}

.art-ask-tock:hover {
  filter: brightness(1.06);
}

.art-ask-tock:focus-visible {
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
  if (window.__TOCK_ARTIFACT_RUNTIME_LOADED__) return;
  window.__TOCK_ARTIFACT_RUNTIME_LOADED__ = true;

  const root = document.documentElement;
  window.__TOCK_DATA__ = window.__TOCK_DATA__ && typeof window.__TOCK_DATA__ === "object"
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
        const currency = spec.includes(":") ? spec.split(":")[1].toUpperCase() : "USD";
        return new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: 2 }).format(value);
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
        const digits = Math.max(0, Math.min(8, Number.parseInt(spec.split(":")[1] || "2", 10) || 2));
        return new Intl.NumberFormat(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
      }
      if (spec === "number") {
        return new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value);
      }
    }
    return String(value);
  }

  function lookupCell(sourceId, rowIndex, colName) {
    if (!sourceId || !colName) return undefined;
    const table = window.__TOCK_DATA__[sourceId];
    if (!table || !Array.isArray(table.rows)) return undefined;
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
            value: Number(row[valueCol]) || 0,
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
    if (rows.length === 0) {
      stage.innerHTML = '<div class="art-chart-empty">No data</div>';
      return;
    }
    const columns = Array.isArray(table.columns) && table.columns.length > 0
      ? table.columns
      : Object.keys(rows[0] || {});
    const xCol = el.getAttribute("x") || columns[0] || "";
    const yAttr = el.getAttribute("y");
    const yCol = yAttr ? yAttr.split(",")[0].trim() : (columns.find((c) => c !== xCol) || xCol);
    const sourceId = el.getAttribute("source") || "";
    const values = rows.map((r) => Number(r[yCol]) || 0);
    const maxVal = Math.max(1, ...values.map((v) => Math.abs(v)));
    const width = 560;
    const height = Math.max(120, heightPx);
    const padL = 36;
    const padR = 16;
    const padT = 16;
    const padB = 28;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;
    const barGap = 8;
    const barW = Math.max(8, (plotW - barGap * (rows.length - 1)) / Math.max(1, rows.length));
    const bars = rows.map((row, idx) => {
      const val = Number(row[yCol]) || 0;
      const barH = Math.max(2, (Math.max(0, val) / maxVal) * plotH);
      const x = padL + idx * (barW + barGap);
      const y = padT + (plotH - barH);
      const label = escapeHtml(String(row[xCol] ?? ""));
      return (
        '<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + barW.toFixed(1) +
        '" height="' + barH.toFixed(1) + '" rx="4" fill="var(--art-chart-' + ((idx % 5) + 1) +
        ')" data-art-source="' + escapeHtml(sourceId) + '" data-art-row="' + idx +
        '" data-art-col="' + escapeHtml(yCol) + '"><title>' + label + ": " + escapeHtml(String(val)) + "</title></rect>" +
        '<text x="' + (x + barW / 2).toFixed(1) + '" y="' + (height - 8) +
        '" text-anchor="middle" font-size="11" fill="var(--art-fg-muted)">' + label.slice(0, 12) + "</text>"
      );
    }).join("");
    stage.innerHTML =
      '<svg viewBox="0 0 ' + width + " " + height + '" width="100%" height="' + height +
      '" role="img" aria-label="' + escapeHtml(el.getAttribute("title") || sourceId || "Chart") + '">' +
      '<line x1="' + padL + '" y1="' + (padT + plotH) + '" x2="' + (width - padR) + '" y2="' + (padT + plotH) +
      '" stroke="var(--art-border)" stroke-width="1" />' +
      bars + "</svg>";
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
        const table = window.__TOCK_DATA__[sourceId] || { columns: [], rows: [] };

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
        const table = window.__TOCK_DATA__[sourceId];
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
  let pendingAgentPayload = null;

  function ensureAskButton() {
    if (askButton) return askButton;
    askButton = document.createElement("button");
    askButton.type = "button";
    askButton.className = "art-ask-tock";
    askButton.textContent = "Ask Tock";
    askButton.addEventListener("click", (event) => {
      event.stopPropagation();
      if (pendingAgentPayload) {
        postToHost(pendingAgentPayload);
      }
      hideAskButton();
    });
    document.body.appendChild(askButton);
    return askButton;
  }

  function showAskButtonAt(rect, payload) {
    const btn = ensureAskButton();
    pendingAgentPayload = payload;
    const top = Math.max(8, Math.min(window.innerHeight - 40, rect.top - 36));
    const left = Math.max(8, Math.min(window.innerWidth - 110, rect.left + rect.width / 2 - 44));
    btn.style.top = top + "px";
    btn.style.left = left + "px";
    btn.dataset.visible = "true";
  }

  function hideAskButton() {
    pendingAgentPayload = null;
    if (askButton) askButton.dataset.visible = "false";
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

  document.addEventListener("click", (event) => {
    const mode = root.dataset.artMode || "view";
    const target = event.target instanceof Element ? event.target : null;
    if (target && target.closest(".art-ask-tock")) return;

    const bound = target ? target.closest("[data-art-source]") : null;
    if (mode === "inspect" && bound) {
      const source = bound.getAttribute("data-art-source") || "";
      const row = Number.parseInt(bound.getAttribute("data-art-row") || "0", 10) || 0;
      const col = bound.getAttribute("data-art-col") || "";
      const value = lookupCell(source, row, col);
      const formatted = (bound.textContent || "").trim();
      clearHighlights();
      bound.setAttribute("data-art-highlighted", "true");
      postToHost({
        type: "artifact:inspect",
        source,
        row,
        col,
        value,
        formatted,
      });
      showAskButtonAt(bound.getBoundingClientRect(), {
        type: "artifact:request-agent",
        title: document.title || "Artifact",
        selectedText: formatted || String(value ?? ""),
        request: "Explain " + source + "[" + row + "]." + col + " (" + (formatted || String(value ?? "")) + ")",
        rawData: { source, row, col, value },
      });
      return;
    }

    if (mode === "select" && bound) {
      const text = (bound.textContent || "").trim();
      if (text) {
        showAskButtonAt(bound.getBoundingClientRect(), {
          type: "artifact:request-agent",
          title: document.title || "Artifact",
          selectedText: text,
          request: "Follow up on: " + text,
        });
        return;
      }
    }

    hideAskButton();
  });

  document.addEventListener("mouseup", () => {
    if ((root.dataset.artMode || "view") !== "select") return;
    const sel = window.getSelection ? window.getSelection() : null;
    const selectedText = sel ? sel.toString().trim() : "";
    if (!selectedText || !sel || sel.rangeCount === 0) return;
    const rect = sel.getRangeAt(0).getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;
    showAskButtonAt(rect, {
      type: "artifact:request-agent",
      title: document.title || "Artifact",
      selectedText,
      request: "Ask about selected text: " + selectedText,
    });
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      hideAskButton();
      clearHighlights();
    }
  });

  window.addEventListener("message", (event) => {
    const msg = event.data;
    if (!msg || typeof msg !== "object" || typeof msg.type !== "string") return;
    if (msg.type === "artifact:theme") {
      applyTheme(msg.vars, msg.appearance);
    } else if (msg.type === "artifact:data") {
      if (msg.provenance && typeof msg.provenance === "object") {
        window.__TOCK_DATA__ = Object.assign({}, window.__TOCK_DATA__, msg.provenance);
        notifyDataUpdate();
      }
    } else if (msg.type === "artifact:mode") {
      if (msg.mode === "view" || msg.mode === "inspect" || msg.mode === "select") {
        root.dataset.artMode = msg.mode;
        if (msg.mode === "view") {
          hideAskButton();
          clearHighlights();
        }
      }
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

  window.tockArtifact = {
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
      });
    },
    getData(sourceId) {
      if (typeof sourceId === "string" && sourceId.length > 0) {
        return window.__TOCK_DATA__[sourceId];
      }
      return window.__TOCK_DATA__;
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
    const currency = spec.includes(":") ? (spec.split(":")[1] ?? "USD").toUpperCase() : "USD";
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
    const formatted = formatNumber(value, options.locale, resolveNumberFormat(format));
    return formatted || fallback;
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
