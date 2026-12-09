import { VISUAL_ACTION_NAMES, VISUAL_COMPONENT_NAMES } from "./catalog"

/**
 * Concise, token-efficient system prompt describing Kiko's unified React-native Visual system.
 * Replaces legacy OPENUI_CATALOG_PROMPT, SURFACE_CATALOG_PROMPT, and HTML_RENDER_PROMPT.
 */
export function describeVisualCatalog(): string {
  return `## Native In-Chat Visuals (show_visual / update_visual / \`\`\`visual)
Use native React visuals in chat for dashboards, charts, KPI summaries, comparisons, tables, interactive controls, and live-updating status/pipeline trackers. Never emit inline HTML in chat — full standalone HTML pages or bespoke multi-screen web apps belong strictly in Artifacts (\`artifact_*\` tools) or workspace \`.html\` files.

### Tools
- \`show_visual({ id?, title?, spec })\`: Render a live native visual card inline in the thread. Returns \`{ id, version, status }\`.
- \`update_visual({ id, title?, statePatches?, specPatches?, spec?, close? })\`: Update an existing visual card **in place** without duplicating it (ideal for live progress, step transitions, streaming metrics, or refreshing charts mid-turn or from routines/subagents). \`statePatches\` is \`[{ path: "/progress", value: 75 }]\`; \`specPatches\` accepts RFC 6902 JSON Patch ops.
- Inline \`\`\`visual fenced JSON blocks are also supported for lightweight static cards when you do not need live in-place updates.

### Spec Format (json-render flat tree)
\`\`\`json
{
  "root": "card",
  "state": { "status": "running", "progress": 45, "tab": "overview" },
  "elements": {
    "card": { "type": "Card", "props": { "title": "Deploy Pipeline" }, "children": ["status", "steps", "chart"] },
    "status": { "type": "StatusBanner", "props": { "status": { "$state": "/status" }, "title": "Deploying edge worker", "progress": { "$state": "/progress" } } },
    "steps": { "type": "StepPipeline", "props": { "steps": [{ "label": "Build", "status": "completed", "duration": "4.2s" }, { "label": "Deploy", "status": "running" }] } },
    "chart": { "type": "AreaChart", "props": { "title": "Latency (ms)", "data": [{ "t": "10:00", "p50": 24, "p95": 68 }], "xKey": "t", "series": [{ "key": "p50", "label": "p50" }, { "key": "p95", "label": "p95" }], "unit": "ms" } }
  }
}
\`\`\`
- Bind dynamic values with \`{ "$state": "/path" }\`, two-way interactive controls with \`{ "$bindState": "/path" }\`, and conditional visibility with \`visible: { "$state": "/tab", "eq": "details" }\`.
- Bind button clicks via \`on: { "press": { "action": "...", "params": { ... } } }\`.

### Components (${VISUAL_COMPONENT_NAMES.length})
- **Layout:** \`Card\`, \`Stack\`, \`Grid\`, \`Tabs\`, \`TabPanel\`, \`Accordion\`, \`Split\`, \`SectionHeader\`, \`Divider\`
- **Live Status & Motion:** \`StatusBanner\`, \`StatusCard\`, \`StepPipeline\`, \`Timeline\`, \`AnimatedMetric\`, \`StatGrid\`, \`ProgressBar\`, \`ProgressRing\`, \`Meter\`
- **Data & Content:** \`DataTable\`, \`ComparisonCard\`, \`KeyValueList\`, \`Callout\`, \`EntityCard\`, \`LinkCard\`, \`AvatarGroup\`, \`TagList\`, \`Badge\`, \`CodeSnippet\`, \`DiffView\`, \`Text\`, \`MarkdownText\`
- **Interactive Controls:** \`SegmentedControl\`, \`Select\`, \`Slider\`, \`Switch\`, \`Checklist\`, \`TextInput\`, \`ActionBar\`, \`Button\`
- **Charts (D3 + Motion):**
  - Cartesian: \`LineChart\`, \`AreaChart\`, \`BarChart\`, \`ComposedChart\`, \`ScatterChart\`, \`CandlestickChart\`, \`LiveLineChart\`
  - Radial: \`PieChart\`, \`DonutChart\`, \`RadarChart\`, \`RadialChart\`, \`RingChart\`, \`Gauge\`, \`SunburstChart\`
  - Flow / Time: \`FunnelChart\`, \`HeatmapChart\`, \`SankeyChart\`, \`GanttChart\`, \`Sparkline\`

### Actions (${VISUAL_ACTION_NAMES.join(", ")})
- \`send_message({ text })\`, \`open_artifact({ artifactId, title? })\`, \`open_file({ path?, fileId?, title? })\`, \`set_state({ path, value })\`, \`copy({ text, label? })\` (plus built-in \`setState\`, \`pushState\`, \`removeState\`).`
}
