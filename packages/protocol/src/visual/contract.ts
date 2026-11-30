/**
 * The visual contract: what an agent may put in a visual and the one prompt section that teaches it. A visual is a body
 * fragment (SVG or canvas, the app's nine components, inline scripts) that runs in a sandboxed frame. The host owns
 * colour, type, spacing, controls and hover, so every visual looks like the app while the drawing stays free.
 * validateVisual runs on the server before a visual is stored; its problems go back to the model to fix.
 */

export const VISUAL_COMPONENTS = ["app-tabs", "app-select", "app-slider", "app-toggle", "app-input", "app-button", "app-stat", "app-table", "app-legend"] as const

export const VISUAL_VARS = ["--text", "--muted", "--faint", "--border", "--grid", "--accent", "--positive", "--negative", "--warning", "--surface", "--font", "--mono"] as const

export const VISUAL_LIMIT = 120_000

const REQUIRED: Record<string, readonly string[]> = {
  "app-tabs": ["name", "options"],
  "app-select": ["name", "options"],
  "app-slider": ["name", "min", "max"],
  "app-toggle": ["name", "label"],
  "app-input": ["name"],
  "app-button": ["name", "label"],
  "app-stat": ["label", "value"],
  "app-table": ["columns", "rows"],
  "app-legend": ["items"],
}
const JSON_ATTRS = ["options", "columns", "rows", "items"]

/** Each rule: what it catches, and the sentence the model reads to fix it. */
const RULES: readonly [RegExp, string][] = [
  [/<(?:button|input|select|textarea|table)\b/i, "Raw button, input, select, textarea and table tags are not allowed: use app-button, app-input, app-select, app-slider, app-toggle and app-table."],
  [/(?:^|[}\s,])(?:html|body)\s*[^{]*\{[^}]*\b(?:margin|padding|background)\b/i, "Never style html or body: the host sets the page, its spacing and its background."],
  [/<(?:html|head|body)\b|<!doctype/i, "Write a body fragment only: no html, head or body tags."],
]

/** Every problem with a visual, or none. Messages are written to the model. */
export function validateVisual(title: string, html: string): string[] {
  const problems: string[] = []
  if (!title.trim()) problems.push("Give the visual a short title (it is drawn as the header row).")
  if (title.length > 120) problems.push("Keep the title under 120 characters.")
  if (!html.trim()) problems.push("The html is empty.")
  if (html.length > VISUAL_LIMIT) problems.push("The html is over 120,000 characters: draw from compact data and loops instead of literal markup.")
  for (const [rule, message] of RULES) if (rule.test(html)) problems.push(message)
  for (const tag of VISUAL_COMPONENTS) {
    const open = html.match(new RegExp("<" + tag + "\\b[^>]*>", "g")) ?? []
    const close = html.match(new RegExp("</" + tag + ">", "g")) ?? []
    if (open.length !== close.length) problems.push("Close every <" + tag + "> with </" + tag + ">.")
    for (const element of open) {
      for (const attr of REQUIRED[tag] ?? []) if (!new RegExp("\\s" + attr + "\\s*=").test(element)) problems.push("<" + tag + "> needs a " + attr + " attribute.")
      for (const attr of JSON_ATTRS) {
        const value = element.match(new RegExp("\\s" + attr + "\\s*=\\s*'([^']*)'"))?.[1]
        if (value === undefined) {
          if (new RegExp("\\s" + attr + "\\s*=\\s*\"").test(element)) problems.push("Write <" + tag + "> " + attr + " as JSON in single quotes: " + attr + "='[\"a\",\"b\"]'.")
          continue
        }
        try {
          JSON.parse(value)
        } catch {
          problems.push("<" + tag + "> " + attr + " is not valid JSON.")
        }
      }
    }
  }
  return [...new Set(problems)]
}

/** The prompt section: the whole contract, short enough to keep in every turn. */
export function visualPrompt(): string {
  return [
    "## Visuals (show_visual)",
    "When a chart, diagram, simulation or small explorable model explains something better than words, call show_visual with a short title and an html body fragment. It renders inline above your reply in a sandboxed frame 320 to 760px wide. Never repeat the title in the html, never describe the visual in your reply, and add only what it cannot show. Prefer one strong visual over several weak ones; several are fine when each earns its place.",
    "",
    "To refine a visual you already drew, call show_visual again with the same id (pass an id the first time, a short slug like \"latency\"): the new version replaces the old one in place and keeps the reader's control values. A new id, or none, draws a new visual.",
    "",
    "Draw with SVG or canvas; there is no chart library, so compute every path yourself. For controls and data use only these components, never raw button, input, select, textarea or table tags. Always write the closing tag, and write JSON attributes in single quotes:",
    "- app-tabs (switch a few views): name, options, value. Before any chart it sits at the right of the title.",
    "- app-select (one of many): name, label, options, value.",
    "- app-slider (a number): name, label, min, max, step, value, format=number|percent|currency|compact.",
    "- app-toggle (on/off): name, label, checked.",
    "- app-input (a number or a search term): name, label, type=number|text, value, placeholder.",
    "- app-button (an action): name, label, variant=primary|secondary. Fires a change with its name.",
    "- app-stat (a headline figure): label, value, delta, note.",
    "- app-table (tabular data): columns (strings or {key,label,align}), rows (arrays or objects).",
    "- app-legend (a series key): items [{label, color}] with color a chart slot 1 to 8. Put it directly above its chart.",
    "options is a JSON array of strings or {value,label}; a value must match an option. Controls that belong together go in one div, which lays them out as a wrapping row.",
    "",
    "Colour is yours to choose: pick a palette that suits the subject (hex, rgb, hsl, oklch, gradients and shadows are all fine), and keep it readable on a dark page. When nothing calls for a palette of its own, the app's neutral theme is ready as variables: var(--text) var(--muted) var(--faint) var(--border) var(--grid) var(--accent) var(--positive) var(--negative) var(--warning) var(--surface), and var(--chart-1) to var(--chart-8) for series. Lines read best at 1.5 to 2px; areas and tiles at a low fill-opacity, which the host lifts under the pointer. Grids are hairlines. Text uses var(--font), numbers and axes var(--mono) at 11px; body text is 12 to 13px. Never give the page itself a background, card, border, margin or padding: the host spaces every block evenly.",
    "",
    "Scripts are classic inline <script> tags. window.visual holds control values by name: visual.state, visual.get(name), visual.set(name, value), visual.on('change', (state, name) => draw()). Draw and update with visual.render(svgElement, markup) instead of innerHTML: the first render draws in, and each later one tweens shapes matched by id or data-key, so call it again with new markup whenever state changes. visual.inset() gives plot margins {top,right,bottom,left}: draw y labels right-aligned at left - 6 and x labels at height - 6, and make the svg exactly the plot plus these margins. visual.color(i) is chart slot i + 1 resolved for canvas. Read document.body.clientWidth (never a fixed width) and redraw on window resize and themechange. Lay out for a phone first.",
    "Tag each mark with data-series, and each point, bar, tile or dot with data-label and data-value (formatted); the host then dims other series on hover and shows every value sharing a label in one tooltip, so never draw tooltips yourself. A line needs a mark per datum to read out: draw a circle for every point (r=\"0\" when you don't want dots) carrying data-series, data-label and data-value; a line with no labelled points shows nothing on hover. visual.send(text) sends a follow-up as the owner (for an action like Add to list); visual.open(url) opens an https link.",
    "The frame can load from the web: libraries from a CDN (for example <script src=\"https://cdn.jsdelivr.net/npm/d3@7\"></script>, three.js, Leaflet with map tiles, Chart.js) and data with fetch. Prefer drawing small charts yourself; reach for a library when it does real work (maps, 3D, force layouts, geo projections). Only when the owner asks for dither, use the host's ordered dither instead of drawing your own: in SVG fill a mark with visual.ditherFill(slot, density) (density 0 to 1; stack two or three bands of rising density for a ramp), on canvas call visual.dither(ctx, x, y, w, h, slot, density) where density may be a function (u, v) => 0..1.",
    "Never write a spec or json-render fence (an older format): earlier replies in a chat may contain them, but every visual now goes through show_visual.",
    "After a visual, your reply is at most three short sentences: what to notice, a caveat such as made-up data, or the next step. Never explain how the visual was built.",
  ].join("\n")
}
