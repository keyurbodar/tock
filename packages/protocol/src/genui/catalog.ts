import { defineCatalog, defineSchema } from "@json-render/core"
import { standardDirectives } from "@json-render/directives"
import { z } from "zod"

/**
 * Tock's generative UI catalog (vercel-labs/json-render). The model answers with a UI when a layout says more than prose:
 * it writes a sentence or two, then a "spec" code fence of JSONL patches (RFC 6902) that builds a flat element tree.
 * Nothing here is a fixed screen: every card is composed from these general pieces, and every action a card offers is
 * one the model chose (a follow-up message, a copy, a link, or a change to the card's own state). The web client renders
 * the same catalog natively (apps/web/src/genui); the server puts genuiPrompt() into the system prompt.
 */

/** The spec shape (json-render's Solid schema, copied so the server needs no UI package). */
export const genuiSchema = defineSchema(
  (s) => ({
    spec: s.object({
      root: s.string(),
      elements: s.record(
        s.object({
          type: s.ref("catalog.components"),
          props: s.propsOf("catalog.components"),
          children: s.array(s.string()),
          visible: { ...s.any(), ...s.optional() },
          repeat: { ...s.any(), ...s.optional() },
        }),
      ),
    }),
    catalog: s.object({
      components: s.map({ props: s.zod(), slots: s.array(s.string()), description: s.string(), example: s.any() }),
      actions: s.map({ params: s.zod(), description: s.string() }),
    }),
  }),
  {
    builtInActions: [
      { name: "setState", description: "Update a value in the card's state at statePath. Params: { statePath: string, value: any }" },
      { name: "pushState", description: "Append to an array in state. Params: { statePath: string, value: any, clearStatePath?: string }" },
      { name: "removeState", description: "Remove an item from an array in state by index. Params: { statePath: string, index: number }" },
    ],
    defaultRules: [
      'Every element MUST include a "children" array; leaves use "children": [].',
      "Before an element references children, output (or be about to output) each child element. A missing child hides its branch.",
      'The "visible" and "on" fields go on the element object, never inside "props".',
      "Put data the card shows or edits in the top-level state field, and use repeat for lists backed by state arrays.",
    ],
  },
)

const tone = z.enum(["default", "muted", "strong", "accent", "positive", "negative", "warning"]).nullable()
const gap = z.enum(["xs", "sm", "md", "lg"]).nullable()
/** The vibrant series every card draws from; accent sets one card's colour (numbers, bars, controls). */
const fill = z.enum(["gradient", "solid", "dither", "dotted", "hatched"]).nullable()
const accent = z.enum(["violet", "cyan", "emerald", "amber", "rose", "sky", "fuchsia", "lime"]).nullable()

export const genuiCatalog = defineCatalog(genuiSchema, {
  components: {
    Stack: { props: z.object({ direction: z.enum(["vertical", "horizontal"]).nullable(), gap, align: z.enum(["start", "center", "end", "stretch", "between"]).nullable(), wrap: z.boolean().nullable() }), slots: ["default"], description: "Lays children out in a column (default) or a row." },
    Grid: { props: z.object({ columns: z.number().int().min(1).max(4).nullable(), gap }), slots: ["default"], description: "Equal columns that wrap to fewer on narrow screens. Use for metric rows and side-by-side cards." },
    Card: { props: z.object({ title: z.string().nullable(), subtitle: z.string().nullable(), aside: z.string().nullable(), tone: z.enum(["default", "panel", "raised", "accent"]).nullable(), accent, dither: z.boolean().nullable() }), slots: ["default"], description: "A group with a hairline edge and a transparent body (the chat shows through). tone panel gives it a surface; accent tints it. aside is a short pill on the right of the title (a tag, a date, a status). accent picks the colour its children inherit. dither adds a dithered wash of the accent (only when the owner asks for dither)." },
    Section: { props: z.object({ title: z.string(), aside: z.string().nullable(), collapsible: z.boolean().nullable(), open: z.boolean().nullable() }), slots: ["default"], description: "A titled group inside a card or the root. Collapsible sections start open unless open is false." },
    Divider: { props: z.object({}), slots: [], description: "A hairline between groups." },
    Heading: { props: z.object({ text: z.string(), level: z.number().int().min(1).max(3).nullable() }), slots: [], description: "A heading; level 1 is the largest." },
    Text: { props: z.object({ text: z.string(), tone, size: z.enum(["sm", "md", "lg"]).nullable() }), slots: [], description: "A paragraph or a short line. Supports **bold**, *italic* and `code`." },
    Badge: { props: z.object({ label: z.string(), tone }), slots: [], description: "A small pill label." },
    Callout: { props: z.object({ title: z.string().nullable(), text: z.string(), tone: z.enum(["info", "success", "warning", "danger"]).nullable() }), slots: [], description: "A highlighted note, tip or warning." },
    Metric: { props: z.object({ label: z.string(), value: z.union([z.string(), z.number()]), unit: z.string().nullable(), delta: z.string().nullable(), trend: z.enum(["up", "down", "flat"]).nullable(), hint: z.string().nullable(), accent, spark: z.array(z.number()).nullable() }), slots: [], description: "One headline figure with its label, e.g. Calories ~2,400. Put several in a Grid. spark draws a tiny trend under it; accent colours it." },
    KeyValue: { props: z.object({ rows: z.array(z.object({ label: z.string(), value: z.union([z.string(), z.number()]) })) }), slots: [], description: "Aligned label and value rows, e.g. Breakfast: 4 eggs, toast. Labels muted on the left." },
    Table: { props: z.object({ columns: z.array(z.object({ key: z.string(), label: z.string(), align: z.enum(["start", "end"]).nullable() })), rows: z.array(z.record(z.string(), z.union([z.string(), z.number()]))) }), slots: [], description: "A table. Numbers align end." },
    List: { props: z.object({ items: z.array(z.string()), ordered: z.boolean().nullable() }), slots: [], description: "A bulleted or numbered list." },
    Checklist: { props: z.object({ items: z.array(z.object({ id: z.string(), label: z.string(), done: z.boolean().nullable() })), statePath: z.string().nullable() }), slots: [], description: "Checkable items. With statePath, ticks are kept in state at that path (an object of id to boolean)." },
    Progress: { props: z.object({ label: z.string().nullable(), value: z.number(), max: z.number().nullable(), tone }), slots: [], description: "A progress bar." },
    Timeline: { props: z.object({ items: z.array(z.object({ time: z.string().nullable(), title: z.string(), text: z.string().nullable() })) }), slots: [], description: "Ordered events or steps with times." },
    BarChart: { props: z.object({ data: z.array(z.object({ label: z.string(), value: z.number(), accent })), unit: z.string().nullable(), horizontal: z.boolean().nullable(), colorful: z.boolean().nullable(), fill, bloom: z.boolean().nullable() }), slots: [], description: "Bars for comparing values; hovering shows each value. horizontal for long labels; colorful gives each bar its own series colour." },
    LineChart: { props: z.object({ labels: z.array(z.string()), series: z.array(z.object({ name: z.string(), values: z.array(z.number()), accent })), unit: z.string().nullable(), area: z.boolean().nullable(), fill, bloom: z.boolean().nullable() }), slots: [], description: "Lines over ordered labels (days, months), up to 4 series, with a crosshair readout on hover. area fills under a single series." },
    DonutChart: { props: z.object({ data: z.array(z.object({ label: z.string(), value: z.number() })), unit: z.string().nullable(), center: z.string().nullable() }), slots: [], description: "Parts of a whole, 2 to 6 slices." },
    Sparkline: { props: z.object({ values: z.array(z.number()), tone }), slots: [], description: "A tiny trend line beside a metric." },
    Button: { props: z.object({ label: z.string(), variant: z.enum(["primary", "secondary", "ghost"]).nullable(), icon: z.enum(["arrow", "send", "copy", "link", "plus", "check"]).nullable() }), slots: [], description: "A button. Bind on.press to an action. For a next step, use the send action with the exact message to send." },
    Tabs: { props: z.object({ tabs: z.array(z.object({ value: z.string(), label: z.string() })), value: z.string().nullable() }), slots: [], description: 'A segmented switch. Bind value with {"$bindState": "/tab"} and show panels with visible: {"$state": "/tab", "eq": "<value>"}.' },
    Toggle: { props: z.object({ label: z.string(), checked: z.boolean().nullable() }), slots: [], description: "An on/off switch. Bind checked with $bindState." },
    Slider: { props: z.object({ label: z.string(), min: z.number(), max: z.number(), step: z.number().nullable(), value: z.number().nullable(), unit: z.string().nullable() }), slots: [], description: "A range input. Bind value with $bindState and compute other props from it with $math or $format." },
    Input: { props: z.object({ label: z.string().nullable(), placeholder: z.string().nullable(), value: z.string().nullable() }), slots: [], description: "A one-line text field. Bind value with $bindState." },
    Select: { props: z.object({ label: z.string().nullable(), options: z.array(z.object({ value: z.string(), label: z.string() })), value: z.string().nullable() }), slots: [], description: "A dropdown. Bind value with $bindState." },
    Compare: { props: z.object({ options: z.array(z.object({ name: z.string(), tag: z.string().nullable(), price: z.string().nullable(), pros: z.array(z.string()).nullable(), cons: z.array(z.string()).nullable(), pick: z.boolean().nullable(), accent })) }), slots: [], description: "Two to four options side by side: name, an optional tag and price, pros and cons. pick marks the recommendation." },
    Choices: { props: z.object({ question: z.string().nullable(), options: z.array(z.object({ label: z.string(), description: z.string().nullable(), send: z.string() })), multiple: z.boolean().nullable() }), slots: [], description: "Cards the owner picks from; picking sends that option's send text as their message (with multiple, they tick several and send once)." },
    Visual: { props: z.object({ title: z.string().nullable(), html: z.string(), height: z.number().nullable() }), slots: [], description: "A custom interactive visual as one self-contained HTML document (inline CSS and JS, canvas or SVG, no network). Use it only when the catalog cannot express the idea (simulations, custom charts, live recomputation, generative art). It runs in a sandbox; style with the CSS variables --accent, --series-1 to --series-8, --text, --muted, --surface, --rule, --font. Call tock.send(text) to send a follow-up as the owner. For dithered canvas art, tockDither.fill(ctx, x, y, w, h, color, 'dither'|'dotted'|'hatched', cellPx) paints ordered-dither cells. The frame sizes itself to the document." },
    Image: { props: z.object({ src: z.string(), alt: z.string(), caption: z.string().nullable() }), slots: [], description: "An image from an https URL or a file the owner shared (tock-file:<id>)." },
  },
  actions: {
    send: { params: z.object({ text: z.string() }), description: "Send this message to toast as the owner, as if they typed it (a next step such as 'Make it leaner')." },
    copy: { params: z.object({ text: z.string() }), description: "Copy text to the clipboard." },
    open: { params: z.object({ url: z.string() }), description: "Open an https link in a new tab." },
  },
})

export const genuiDirectives = standardDirectives

/** The fence the model writes and the client renders. */
export const GENUI_FENCE = "spec"

/** The system prompt section: when to answer with a UI, and the catalog. Built once. */
let built: string | undefined
export function genuiPrompt() {
  return (built ??= genuiCatalog.prompt({
    system: "## Visual answers (generative UI)\nYou can answer with an interactive card as well as words. When a layout says more than prose, add one to your reply as below.",
    mode: "inline",
    directives: genuiDirectives,
    customRules: [
      "Answer with a UI only when a layout says more than prose: plans, schedules, comparisons, dashboards, figures, step lists, calculators, forms, charts. For a plain answer, write prose and no spec.",
      "Write one to three sentences first, then the spec fence. After the fence you may add one short closing line.",
      "Keep it compact: one card or a few, real content, no placeholder text. Prefer Metric rows on top, then the details.",
      "Every button must do something real: send a specific follow-up message, copy text, or open a link. Never invent other actions.",
      "Use the owner's language and numbers. Never output raw HTML outside a Visual's html prop.",
      "Make it vivid and alive: give each card an accent, colour charts, prefer interactive controls (Tabs, Slider, Toggle, Choices) when the owner would want to explore, and bind them to state so the card reacts in place.",
      "Design rules (the components already carry the type scale, spacing rhythm and colours, so compose rather than decorate): one idea per card; a clear hierarchy of title, then the key figures (Metric in a Grid), then detail; short labels (1 to 3 words) and sentence case; numbers formatted for reading (2.4k, 38%, $1,200); at most one accent per card and the same accent for the same meaning across cards; group with Stack and Grid gaps instead of extra Cards; leave Cards transparent unless a group needs a surface (tone panel).",
      "Prefer catalog components; they stream in piece by piece. Use Visual only when the catalog cannot express it, and keep its document small.",
      "Dither (dither-kit look) only when the owner asks for dither: fill dither, dotted or hatched on BarChart and LineChart, bloom for glow, Card dither for a dithered wash, and tockDither in a Visual.",
    ],
  }))
}
