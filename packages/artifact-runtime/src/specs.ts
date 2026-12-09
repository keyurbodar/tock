export const ARTIFACT_REFERENCE_SPECS = {
  "design-system.md": `# Kiko Artifact Design System

Use the \`--art-*\` token layer so artifacts harmonize with dark and light host themes and respond to 0ms \`artifact:theme\` hot-swaps.

## Default Theme: \`sunset\` (Dark)

| Token | Value | Role |
| --- | --- | --- |
| \`--art-chart-1\` | \`oklch(0.75 0.183 55.934)\` | Primary warm amber / lead series |
| \`--art-chart-2\` | \`oklch(0.712 0.194 13.428)\` | Coral rose / secondary series |
| \`--art-chart-3\` | \`oklch(0.879 0.169 91.605)\` | Sunlit gold / highlight series |
| \`--art-chart-4\` | \`oklch(0.714 0.203 305.504)\` | Orchid violet / tertiary series |
| \`--art-chart-5\` | \`oklch(0.899 0.061 343.231)\` | Soft blush / supporting series |

## \`bklit\` Palettes

Prefer curated \`bklit\` OKLCH series palettes for multi-series charts so adjacent series stay distinguishable on both dark and light grounds:

- **sunset** (default): amber, coral, gold, orchid, blush.
- **ocean**: cyan, cobalt, teal, sky, indigo — ideal for infrastructure and latency telemetry.
- **forest**: emerald, sage, lime, mint, pine — ideal for sustainability, growth, and revenue mix.
- **mono**: stepped neutral luminance ramps — ideal for editorial tables and single-highlight comparisons.

## Semantic Surface & Ink Tokens

- Surfaces: \`--art-bg\`, \`--art-surface\`, \`--art-surface-muted\`
- Ink: \`--art-fg\`, \`--art-fg-muted\`
- Borders & Focus: \`--art-border\`, \`--art-border-strong\`, \`--art-accent\`, \`--art-accent-fg\`, \`--art-ring\`
- Status: \`--art-positive\`, \`--art-negative\`, \`--art-warning\`
- Shape & Motion: \`--art-radius\`, \`--art-radius-sm\`, \`--art-transition-fast\`, \`--art-transition-base\`

## Typography & Spacing

- Body size \`14px\` with \`1.55\` line-height; prose measure \`60–72ch\`.
- Apply \`font-variant-numeric: tabular-nums\` to every metric, delta, axis label, and numeric table cell.
- Use \`8px\` / \`12px\` / \`16px\` / \`24px\` spacing cadence; keep card padding at \`16px\`.
- Avoid \`vh\` units or \`height: 100%\` on \`html\`/\`body\` so the auto-sizing iframe measures natural content height cleanly.
- Never rely on hardcoded dark-only hex colors for text or borders — always reference \`--art-*\` tokens so light mode stays legible at >= 4.5:1 text contrast.
`,

  "dashboard.md": `# Reactive Data Dashboards

Build live, provenance-backed dashboards backed by a Reactive Data DAG (\`sources\` + \`formulas\`) and the built-in Custom Elements.

## Reactive Data DAG

1. **Sources**: Declare raw data pulls (SQL, CSV, API, or workspace JSON) keyed by stable source IDs (e.g. \`revenue_monthly\`, \`kpis\`).
2. **Formulas**: Derive totals, rolling averages, rankings, and deltas using \`d3\` helpers (\`d3-array\`, \`d3-format\`, \`d3-time-format\`) so every rendered number traces to a deterministic source cell.
3. **Live Updates**: When the host sends \`artifact:data\` via \`postMessage\`, \`window.__KIKO_DATA__\` merges and every mounted \`<art-val>\`, \`<art-kpi>\`, \`<art-chart>\`, and \`<art-table>\` re-renders reactively without a page reload.

## Provenance-Bound Custom Elements

- \`<art-val source="kpis" col="arr" row="0" format="currency:USD"></art-val>\` — inline metric with click-to-inspect provenance.
- \`<art-kpi label="Net Revenue" source="kpis" col="net_rev" format="currency:USD" delta-col="net_rev_yoy" delta-format="percent" subtitle="vs prior quarter"></art-kpi>\`
- \`<art-chart source="revenue_monthly" type="bar" x="month" y="revenue,forecast" title="Monthly Revenue" height="280"></art-chart>\`
- \`<art-table source="accounts" columns="account,segment,arr,delta" searchable sortable limit="25"></art-table>\`

## Layout & Refresh Policies

- Lead with a responsive KPI strip (\`grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px;\`).
- Pair 1–2 primary charts with a searchable provenance table underneath.
- Choose refresh policy per data volatility: \`manual\` for snapshots, \`on-open\` for daily reports, or interval polling only when real-time monitoring is explicitly requested.
`,

  "scrollyteller.md": `# Scrollyteller Visual Explainers

Pair a concise narrative column with a sticky visual stage that transitions cleanly as each chapter enters the viewport.

## Structure

- Desktop: two-column grid (\`grid-template-columns: minmax(260px, 38%) 1fr; gap: 24px; align-items: start;\`).
- Mobile (\`< 720px\`): stack the sticky visual above compact narrative cards.
- Keep the visual figure sticky with \`position: sticky; top: 16px;\` and a fixed pixel height (e.g. \`360px\`) — never \`100vh\`.

## Step Activation Pattern

- Tag narrative sections with \`data-step="0"\`, \`data-step="1"\`, etc.
- Observe steps with \`IntersectionObserver({ threshold: 0.55 })\` to toggle \`data-active="true"\` and update the sticky chart/SVG state.
- Animate only composite properties (\`transform\`, \`opacity\`) with \`var(--art-transition-base)\` and honor \`prefers-reduced-motion: reduce\`.

## Data Integrity

- Bind narrative figures inline with \`<art-val source="..." col="..." row="..." format="...">\` so readers can switch to \`inspect\` mode and click any claim in the story to verify its source row.
- Keep each step to 2–4 short sentences focused on a single visual transition.
`,

  "visual-short.md": `# Visual Short (Executive Brief)

Design a tight, single-screen card that communicates one decision-ready takeaway in under five seconds.

## Composition Rules

1. **One Headline Takeaway**: Lead with a declarative finding, not a generic label (e.g. "APAC drove 62% of Q4 expansion" instead of "Q4 Revenue").
2. **2–4 Key Metrics**: Use a compact row of \`<art-kpi>\` elements with clear deltas.
3. **One Focal Visual**: Include at most one \`<art-chart>\` (height \`220px–260px\`) or custom SVG comparison that proves the headline.
4. **Zero Scroll Clutter**: Omit deep appendices, multi-tab chrome, and dense raw tables; link deeper follow-ups via \`window.kikoArtifact.requestAgent\`.

## Styling Guardrails

- Use subtle tonal hierarchy (\`--art-surface\` over \`--art-bg\`, \`1px solid var(--art-border)\`).
- Keep total vertical height compact (\`320px–560px\`) with clean breathing room.
`,

  "visual-analysis.md": `# Deep-Dive Visual Analysis

Combine structured editorial prose, multi-angle charts, and verifiable provenance tables in a single analytical report.

## Document Flow

1. **Executive Summary**: 2–3 sentences with inline \`<art-val>\` bindings for headline metrics.
2. **Primary Breakdown**: Pair a trend \`<art-chart type="line">\` or \`<art-chart type="area">\` with a categorical \`<art-chart type="bar">\` side-by-side on wide screens.
3. **Drivers & Anomalies**: Call out top positive and negative contributors; bind every cited number to its source row so \`inspect\` mode highlights the exact cell.
4. **Methodology & Caveats**: State time window, filters, and exclusions clearly in a muted callout block.
5. **Supporting Evidence**: End with a searchable, sortable \`<art-table searchable sortable>\` exposing the underlying provenance rows.

## Craft Checklist

- Align all numeric table cells right with \`tabular-nums\`.
- Format currencies, percentages, and large numbers consistently across prose, KPIs, and charts.
`,

  "markdown-report.md": `# Data-Bound Markdown Reports

Write crisp editorial Markdown where live data values stay synchronized via mustache-style provenance bindings.

## Binding Syntax

Use \`{{source.field | format}}\` (or \`{{source[row].field | format}}\` for non-zero rows):

- \`{{summary.total_revenue | currency:USD}}\`
- \`{{summary.yoy_growth | percent}}\`
- \`{{summary.active_users | compact}}\`
- \`{{summary.order_count | integer}}\`
- \`{{summary.conversion_rate | decimal:2}}\`

When compiled to HTML, bindings render as \`<art-val source="..." col="..." row="..." format="...">\` so they update live on \`artifact:data\` messages and support click-to-inspect provenance.

## Embedding Rich Visuals

- Mix concise Markdown prose, bullet takeaways, and blockquotes with embedded \`<art-kpi>\`, \`<art-chart>\`, and \`<art-table>\` tags.
- Keep headings scannable (\`#\`, \`##\`, \`###\`) and tables focused on the 4–6 highest-signal columns.
`,

  "web-page.md": `# Interactive Web Pages

You have 100% creative freedom over HTML structure, CSS layouts, animations, SVG, Canvas, and JavaScript. The artifact runtime stays in \`@layer art-base\` so your custom styles always win cleanly.

## Runtime Globals (\`window.kikoArtifact\`)

- \`window.kikoArtifact.getData(sourceId?)\` — read live provenance data (or all sources when omitted).
- \`window.kikoArtifact.setTheme(vars, appearance?)\` — hot-swap CSS custom properties and re-theme live ECharts instances in 0ms.
- \`window.kikoArtifact.attachUrl(fileId)\` — resolve workspace attachments to \`/api/files/:id\` URLs for \`<img>\`, \`<video>\`, \`<audio>\`, or download links.
- \`window.kikoArtifact.requestAgent({ title, selectedText, request, draftPath, referenceSpec, rawData })\` — hand off interactive user actions or follow-up prompts back to the Kiko agent.

## Interactive Primitives & Motion

- Pair custom elements or \`@ui-sdk/web\` behaviors for accessible tabs, dialogs, sliders, and popovers.
- Use CSS transitions and \`requestAnimationFrame\` for responsive interactions; respect \`prefers-reduced-motion: reduce\`.
- Keep all state in memory — sandboxed iframes have an opaque origin, so never read or write \`localStorage\`, \`sessionStorage\`, or \`document.cookie\`.
- Let content determine document height (no \`100vh\` / \`height: 100%\` on \`html\`/\`body\`) so the host \`ResizeObserver\` frame fits cleanly without scrollbars or growth loops.
`,
} as const satisfies Record<string, string>;

export type ArtifactReferenceSpecName = keyof typeof ARTIFACT_REFERENCE_SPECS;

const SPEC_NAMES: readonly ArtifactReferenceSpecName[] = [
  "design-system.md",
  "dashboard.md",
  "scrollyteller.md",
  "visual-short.md",
  "visual-analysis.md",
  "markdown-report.md",
  "web-page.md",
];

function isSpecName(name: string): name is ArtifactReferenceSpecName {
  return Object.hasOwn(ARTIFACT_REFERENCE_SPECS, name);
}

export function getArtifactReferenceSpec(name: string): string | null {
  const normalized = name
    .trim()
    .replace(/^\.?\//, "")
    .toLowerCase();
  if (normalized.length === 0) return null;
  if (isSpecName(normalized)) {
    return ARTIFACT_REFERENCE_SPECS[normalized];
  }
  const withExtension = normalized.endsWith(".md") ? normalized : `${normalized}.md`;
  if (isSpecName(withExtension)) {
    return ARTIFACT_REFERENCE_SPECS[withExtension];
  }
  return null;
}

export function listArtifactReferenceSpecs(): string[] {
  return [...SPEC_NAMES];
}
