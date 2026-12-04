/**
 * The visual contract: what an agent may put in a visual and the one prompt section that teaches it. A visual is a body
 * fragment (SVG or canvas, the app's nine components, inline scripts) that runs in a sandboxed frame. The host owns
 * colour, type, spacing, controls and hover, so every visual looks like the app while the drawing stays free.
 * validateVisual runs on the server before a visual is stored; its problems go back to the model to fix.
 */

export const VISUAL_COMPONENTS = ["app-stat", "app-table", "app-legend"] as const

export const VISUAL_VARS = ["--text", "--muted", "--faint", "--border", "--grid", "--accent", "--positive", "--negative", "--warning", "--surface", "--font", "--mono"] as const

export const VISUAL_LIMIT = 120_000

const REQUIRED: Record<string, readonly string[]> = {
  "app-stat": ["label", "value"],
  "app-table": ["columns", "rows"],
  "app-legend": ["items"],
}
const JSON_ATTRS = ["columns", "rows", "items"]

/** Each rule: what it catches, and the sentence the model reads to fix it. */
const RULES: readonly [RegExp, string][] = [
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
    "Draw with SVG or canvas (or a library from a CDN when it does real work). Controls are the app's ui-sdk web components (@ui-sdk/web, already loaded in the frame), never hand-built widgets; they handle keyboard, focus and popups and wear the app's look through --ui-* tokens you may restyle. Give a control a name and its value lands in visual.state under that name (visual.on('change') fires, visual.get(name) reads it). Compose them exactly like this:",
    "- Select: <ui-select name=\"metric\" default-value=\"p95\"><ui-select-label>Metric</ui-select-label><ui-select-trigger><button><ui-select-value></ui-select-value></button></ui-select-trigger><ui-select-content><ui-select-item value=\"p50\" label=\"Median\">Median</ui-select-item><ui-select-item value=\"p95\" label=\"95th\">95th</ui-select-item></ui-select-content></ui-select>",
    "- Segmented control (a few views; first in the body it sits at the right of the title): <ui-segmented-control name=\"view\" default-value=\"flow\"><ui-segmented-control-indicator></ui-segmented-control-indicator><ui-segmented-control-item value=\"flow\">Flow</ui-segmented-control-item><ui-segmented-control-item value=\"tree\">Tree</ui-segmented-control-item></ui-segmented-control>",
    "- Slider: <ui-slider name=\"points\" min=\"12\" max=\"96\" default-value=\"48\"><ui-slider-value></ui-slider-value><ui-slider-control><ui-slider-track><ui-slider-indicator></ui-slider-indicator><ui-slider-thumb aria-label=\"Points\"></ui-slider-thumb></ui-slider-track></ui-slider-control></ui-slider>",
    "- Switch: <label><ui-switch name=\"smooth\" default-checked><ui-switch-thumb></ui-switch-thumb></ui-switch> Smooth</label>",
    "- Number input: <ui-number-input name=\"line\" default-value=\"125\"><ui-number-input-group><ui-number-input-control><input aria-label=\"Line at\"></ui-number-input-control></ui-number-input-group></ui-number-input>; text: <ui-input name=\"q\"><input placeholder=\"Search\"></ui-input>",
    "- Button: <ui-button><button id=\"reseed\">Reseed</button></ui-button> (listen for click on the button). Also available: ui-tabs, ui-checkbox, ui-radio, ui-toggle, ui-combobox, ui-date-picker, ui-calendar, ui-dialog, ui-popover, ui-tooltip, ui-menu, ui-tree, ui-timeline, ui-rating, ui-progress, ui-meter, composed the same way (root, parts, your own native button or input inside a part).",
    "Display pieces the app draws: app-stat (label, value, delta, note), app-table (columns: strings or {key,label,align}; rows: arrays or objects) and app-legend (items [{label, color}] with color a chart slot 1 to 8, directly above its chart). Write their JSON attributes in single quotes and close every tag. Controls that belong together go in one div, which lays them out as a wrapping row.",
    "To let the owner answer by picking instead of typing, put the controls in a form and call visual.send(text) with what they chose in plain words when they submit; nothing about the choices is fixed in advance.",
    "",
    "Colour is yours to choose: pick a palette that suits the subject (hex, rgb, hsl, oklch, gradients and shadows are all fine), and keep it readable on a dark page. When nothing calls for a palette of its own, the app's neutral theme is ready as variables: var(--text) var(--muted) var(--faint) var(--border) var(--grid) var(--accent) var(--positive) var(--negative) var(--warning) var(--surface), and var(--chart-1) to var(--chart-8) for series. Lines read best at 1.5 to 2px; areas and tiles at a low fill-opacity, which the host lifts under the pointer. Grids are hairlines. Text uses var(--font), numbers and axes var(--mono) at 11px; body text is 12 to 13px. Never give the page itself a background, card, border, margin or padding: the host spaces every block evenly.",
    "",
    "Scripts are classic inline <script> tags. window.visual holds control values by name: visual.state, visual.get(name), visual.set(name, value), visual.on('change', (state, name) => draw()). Draw and update with visual.render(svgElement, markup) instead of innerHTML: the first render draws at once, and each later one tweens shapes matched by id or data-key, so call it again with new markup whenever state changes. visual.inset() gives plot margins {top,right,bottom,left}: draw y labels right-aligned at left - 6 and x labels at height - 6, and make the svg exactly the plot plus these margins. visual.color(i) is chart slot i + 1 resolved for canvas. Read document.body.clientWidth (never a fixed width) and redraw on window resize and themechange. Lay out for a phone first.",
    "Tag each mark with data-series, and each point, bar, tile or dot with data-label and data-value (formatted); the host then dims other series on hover and shows every value sharing a label in one tooltip, so never draw tooltips yourself. A line needs a mark per datum to read out: draw a circle for every point (r=\"0\" when you don't want dots) carrying data-series, data-label and data-value; a line with no labelled points shows nothing on hover. visual.send(text) sends a follow-up as the owner (for an action like Add to list); visual.open(url) opens an https link.",
    "The frame can load from the web: libraries from a CDN (for example <script src=\"https://cdn.jsdelivr.net/npm/d3@7\"></script>, three.js, Leaflet with map tiles, Chart.js) and data with fetch. Prefer drawing small charts yourself; reach for a library when it does real work (maps, 3D, force layouts, geo projections). Only when the owner asks for dither, use the host's ordered dither instead of drawing your own: in SVG fill a mark with visual.ditherFill(slot, density) (density 0 to 1; stack two or three bands of rising density for a ramp), on canvas call visual.dither(ctx, x, y, w, h, slot, density) where density may be a function (u, v) => 0..1.",
    "Never write a spec or json-render fence (an older format): earlier replies in a chat may contain them, but every visual now goes through show_visual.",
    "After a visual, your reply is at most three short sentences: what to notice, a caveat such as made-up data, or the next step. Never explain how the visual was built.",
  ].join("\n")
}
