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

const COLOR_WORDS =
  "red|green|blue|white|black|gray|grey|orange|yellow|purple|pink|cyan|magenta|teal|navy|maroon|olive|lime|aqua|silver|gold|indigo|violet|brown|crimson|coral|salmon|tomato|turquoise|beige|ivory|khaki|lavender|orchid|plum|tan|wheat"

/** Each rule: what it catches, and the sentence the model reads to fix it. */
const RULES: readonly [RegExp, string][] = [
  [/(^|[\s:"'(=,;])#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3}(?:[0-9a-fA-F]{2})?)?\b(?!\s*[{\w-]*\s*[{])/, "Hex colours are not allowed: use var(--text), var(--muted), var(--accent) or var(--chart-1) to var(--chart-8), or visual.color(i) in scripts."],
  [/\b(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch|color)\s*\(/i, "rgb(), hsl(), oklch() and other colour functions are not allowed: use the theme variables, or visual.color(i) in scripts."],
  [new RegExp("(?:fill|stroke|color|background|stop-color|fillStyle|strokeStyle)\\s*[:=]\\s*[\"']?(?:" + COLOR_WORDS + ")\\b", "i"), "Named colours are not allowed: use the theme variables."],
  [/(?:linear|radial|conic|repeating-linear|repeating-radial)-gradient\s*\(|<(?:linear|radial)Gradient\b|create(?:Linear|Radial|Conic)Gradient\s*\(/i, "Gradients are not allowed: use flat fills from the chart slots (an area at fill-opacity .12 to .3)."],
  [/\b(?:box-shadow|text-shadow|drop-shadow|shadowBlur|shadowColor)\b/i, "Shadows and glows are not allowed: marks sit flat on the page."],
  [/<(?:button|input|select|textarea|table)\b/i, "Raw button, input, select, textarea and table tags are not allowed: use app-button, app-input, app-select, app-slider, app-toggle and app-table."],
  [/\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts)\b|\bimport\s*\(/, "The frame has no network: inline all data as literals."],
  [/<script[^>]+\b(?:src|type\s*=\s*["']?module)/i, "Only classic inline scripts run: no src and no modules."],
  [/(?:src|href)\s*=\s*["']?(?:https?:)?\/\/|url\(\s*["']?(?:https?:)?\/\//i, "Remote images, styles and fonts are not allowed: the frame has no network."],
  [/(?:^|[}\s,])(?:html|body)\s*[^{]*\{[^}]*\b(?:margin|padding|background)\b/i, "Never style html or body: the host sets the page, its spacing and its background."],
  [/\.innerHTML\s*=/, "Draw with visual.render(svg, markup) instead of setting innerHTML, so changes tween instead of flashing."],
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
    "Colour only with theme variables: var(--text) var(--muted) var(--faint) var(--border) var(--grid) var(--accent) var(--positive) var(--negative) var(--warning) var(--surface), and var(--chart-1) to var(--chart-8) for series, in slot order. Hex, rgb(), hsl(), named colours, gradients and shadows are rejected. Lines are 1.5 to 2px strokes; areas and tiles use their slot at fill-opacity .12 to .3 (the host lifts the one under the pointer). Grids are hairlines in var(--grid). Text uses var(--font), numbers and axes var(--mono) at 11px in var(--faint); body text is 12 to 13px. No cards, borders around the visual, backgrounds, margins or padding: the host spaces every block evenly.",
    "",
    "Scripts are classic inline <script> tags. window.visual holds control values by name: visual.state, visual.get(name), visual.set(name, value), visual.on('change', (state, name) => draw()). Draw and update with visual.render(svgElement, markup) instead of innerHTML: the first render draws in, and each later one tweens shapes matched by id or data-key, so call it again with new markup whenever state changes. visual.inset() gives plot margins {top,right,bottom,left}: draw y labels right-aligned at left - 6 and x labels at height - 6, and make the svg exactly the plot plus these margins. visual.color(i) is chart slot i + 1 resolved for canvas. Read document.body.clientWidth (never a fixed width) and redraw on window resize and themechange. Lay out for a phone first.",
    "Tag each mark with data-series, and each point, bar, tile or dot with data-label and data-value (formatted); the host then dims other series on hover and shows every value sharing a label in one tooltip, so never draw tooltips yourself. A line needs a mark per datum to read out: draw a circle for every point (r=\"0\" when you don't want dots) carrying data-series, data-label and data-value; a line with no labelled points shows nothing on hover. visual.send(text) sends a follow-up as the owner (for an action like Add to list); visual.open(url) opens an https link.",
    "The frame has no network: inline all data. Only when the owner asks for dither, use the host's ordered dither instead of drawing your own: in SVG fill a mark with visual.ditherFill(slot, density) (density 0 to 1; stack two or three bands of rising density for a ramp), on canvas call visual.dither(ctx, x, y, w, h, slot, density) where density may be a function (u, v) => 0..1.",
    "Never write a spec or json-render fence (an older format): earlier replies in a chat may contain them, but every visual now goes through show_visual.",
    "After a visual, your reply is at most three short sentences: what to notice, a caveat such as made-up data, or the next step. Never explain how the visual was built.",
  ].join("\n")
}
