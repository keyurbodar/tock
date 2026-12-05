export const HTML_RENDER_MAX_BYTES = 160_000
export const HTML_RENDER_MIN_HEIGHT = 120
export const HTML_RENDER_MAX_HEIGHT = 4000
export const HTML_RENDER_DEFAULT_HEIGHT = 360

export interface HtmlRenderMeta {
  readonly id: string
  readonly title: string
  readonly version: number
  readonly height?: number
  readonly updatedAt: number
}

export function validateHtmlRender(title: string, html: string): string[] {
  const problems: string[] = []
  if (!title.trim()) problems.push("Give the visual a short title.")
  if (title.length > 120) problems.push("Keep the title under 120 characters.")
  if (!html.trim()) problems.push("The html is empty.")
  if (html.length > HTML_RENDER_MAX_BYTES) {
    problems.push(`The html exceeds ${HTML_RENDER_MAX_BYTES} bytes. Draw from compact data and loops instead of literal markup.`)
  }
  return problems
}

export function htmlRenderPrompt(): string {
  return [
    "## Custom HTML Visuals (render_html)",
    "Use `show_surface` first for forms, KPIs, tables, breakdowns, and standard bar/line/area charts.",
    "Use `render_html` only when a bespoke Canvas, WebGL/Three.js, D3 force graph, interactive simulation, map, or custom mockup cannot be expressed with `show_surface`.",
    "Pass a short `title`, optional `id` (to update in place), optional `height` (CSS px, 120–2000), and self-contained `html` (body fragment or full document; CDN libraries allowed).",
    "Use theme CSS variables on `:root` (`--background`, `--foreground`, `--muted`, `--card`, `--border`, `--accent`, `--success`, `--warning`, `--danger`, `--chart-1`..`--chart-8`, `--radius`, `--font-sans`, `--font-mono`). Leave `html` and `body` with transparent background and zero margin; do not use `vh` or `height: 100%` on `html`/`body`.",
  ].join("\n")
}
