import {
  action,
  createLibrary,
  defineAction,
  defineComponent,
  defineFunction,
  markReactive,
  type ComponentGroup,
  type Library,
} from "@openuidev/lang-core"
import { z } from "zod/v4"

/**
 * Helper to mark a Zod schema as reactive ($binding<T>) in @openuidev/lang-core so interactive
 * inputs (OptionCards, Chips, Slider, Toggle, Input, Select, DatePicker, Tabs, EditableTable)
 * automatically accept reactive `$state` bindings in OpenUI Lang.
 */
function reactive<T extends z.ZodType>(schema: T): T {
  markReactive(schema)
  return schema
}

const noop = () => null

const Tone = z.enum(["neutral", "good", "warn", "bad"])
const Palette = z.union([z.string(), z.array(z.string())])
const ChartVariant = z.enum([
  "bar",
  "stacked-bar",
  "horizontal-bar",
  "line",
  "area",
  "stacked-area",
  "pie",
  "donut",
  "radial-bar",
  "radar",
  "scatter",
  "funnel",
  "gauge",
  "treemap",
  "sparkline",
])

const SourceSchema = z.object({
  title: z.string(),
  sourceName: z.string().optional(),
  url: z.string().optional(),
})

// ── Custom Library Functions (usable inside expressions as @Fn(...)) ──

export const tockOpenUIFunctions = [
  defineFunction({
    name: "FormatCurrency",
    description: 'Formats a number as currency (e.g. @FormatCurrency(42600, "EUR") -> "€42,600")',
    params: z.object({
      amount: z.number(),
      currency: z.string().optional(),
    }),
    returns: z.string(),
    fn: ({ amount, currency }) => {
      if (!Number.isFinite(amount)) return "—"
      const code = (currency ?? "USD").trim().toUpperCase()
      try {
        return new Intl.NumberFormat(undefined, {
          style: "currency",
          currency: code,
          maximumFractionDigits: Number.isInteger(amount) ? 0 : 2,
        }).format(amount)
      } catch {
        const num = Number.isInteger(amount) ? amount.toLocaleString() : amount.toLocaleString(undefined, { maximumFractionDigits: 2 })
        return `${num} ${code}`
      }
    },
  }),
  defineFunction({
    name: "FormatNumber",
    description: 'Formats a number with grouping and optional unit (e.g. @FormatNumber(14.2, "ms") -> "14.2 ms")',
    params: z.object({
      value: z.number(),
      unit: z.string().optional(),
    }),
    returns: z.string(),
    fn: ({ value, unit }) => {
      if (!Number.isFinite(value)) return "—"
      const formatted = Number.isInteger(value)
        ? value.toLocaleString()
        : value.toLocaleString(undefined, { maximumFractionDigits: 2 })
      return unit ? `${formatted} ${unit}` : formatted
    },
  }),
  defineFunction({
    name: "Percent",
    description: 'Computes percentage string from part/total (e.g. @Percent(3, 4) -> "75%")',
    params: z.object({
      part: z.number(),
      total: z.number(),
    }),
    returns: z.string(),
    fn: ({ part, total }) => {
      if (!Number.isFinite(part) || !Number.isFinite(total) || total === 0) return "0%"
      return `${Math.round((part / total) * 100)}%`
    },
  }),
  defineFunction({
    name: "Concat",
    description: "Joins text/numbers into one string",
    params: z.object({
      parts: z.array(z.union([z.string(), z.number(), z.boolean(), z.null()])),
    }),
    returns: z.string(),
    fn: ({ parts }) => parts.filter((p) => p !== null && p !== undefined).map(String).join(""),
  }),
]

// ── Custom Library Actions (usable in buttons as @Copy("...")) ──

export const copyAction = defineAction({
  name: "Copy",
  description: "Copies text to the user's clipboard in 0ms",
  params: z.object({
    text: z.string(),
  }),
})

export const tockOpenUIActions = [copyAction]

// ── Leaf / Sub-item Components ──

const Tag = defineComponent({
  name: "Tag",
  description: "Compact status or category pill",
  props: z.object({
    label: z.string(),
    tone: Tone.optional(),
  }),
  component: noop,
})

const TagBlock = defineComponent({
  name: "TagBlock",
  description: "Row of Tag pills",
  props: z.object({
    tags: z.array(Tag.ref),
  }),
  component: noop,
})

const CardHeader = defineComponent({
  name: "CardHeader",
  description: "Editorial card header with title, optional subtitle, and badge",
  props: z.object({
    title: z.string(),
    subtitle: z.string().optional(),
    badge: z.string().optional(),
  }),
  component: noop,
})

const InlineHeader = defineComponent({
  name: "InlineHeader",
  description: "Compact sub-section heading with optional description",
  props: z.object({
    title: z.string(),
    description: z.string().optional(),
  }),
  component: noop,
})

const TextContent = defineComponent({
  name: "TextContent",
  description: "Concise text block (role: body | subtle | label | lead)",
  props: z.object({
    text: z.string(),
    role: z.enum(["body", "subtle", "label", "lead"]).optional(),
  }),
  component: noop,
})

const Callout = defineComponent({
  name: "Callout",
  description: "Highlighted summary, insight, warning, or live savings banner",
  props: z.object({
    text: z.string(),
    title: z.string().optional(),
    tone: Tone.optional(),
  }),
  component: noop,
})

const Separator = defineComponent({
  name: "Separator",
  description: "Subtle visual breathing room between sections",
  props: z.object({}),
  component: noop,
})

const CodeBlock = defineComponent({
  name: "CodeBlock",
  description: "Monospace code snippet with native Copy button",
  props: z.object({
    code: z.string(),
    language: z.string().optional(),
  }),
  component: noop,
})

const Image = defineComponent({
  name: "Image",
  description: "Standalone image with click-to-zoom lightbox",
  props: z.object({
    src: z.string(),
    alt: z.string(),
    caption: z.string().optional(),
  }),
  component: noop,
})

const ImageGallery = defineComponent({
  name: "ImageGallery",
  description: "Responsive multi-image grid with lightbox zoom",
  props: z.object({
    images: z.array(Image.ref),
  }),
  component: noop,
})

// ── Hero & Editorial Cards ──

const HeroMetric = defineComponent({
  name: "HeroMetric",
  description: "Large editorial hero number with optional delta badge, subtitle, strikethrough comparison, tone, and hover hint",
  props: z.object({
    label: z.string(),
    value: z.union([z.string(), z.number()]),
    delta: z.string().optional(),
    subtitle: z.string().optional(),
    comparison: z.string().optional(),
    tone: Tone.optional(),
    hint: z.string().optional(),
  }),
  component: noop,
})

const StatItem = defineComponent({
  name: "StatItem",
  description: "Single KPI tile inside Stats",
  props: z.object({
    label: z.string(),
    value: z.union([z.string(), z.number()]),
    detail: z.string().optional(),
    tone: Tone.optional(),
    hint: z.string().optional(),
  }),
  component: noop,
})

const Stats = defineComponent({
  name: "Stats",
  description: "Responsive 1-4 column KPI strip",
  props: z.object({
    items: z.array(StatItem.ref),
  }),
  component: noop,
})

const SnippetCardItem = defineComponent({
  name: "SnippetCardItem",
  description: "Compact key/value fact card",
  props: z.object({
    label: z.string(),
    value: z.union([z.string(), z.number()]),
    subtitle: z.string().optional(),
    tone: Tone.optional(),
  }),
  component: noop,
})

const SnippetCardBlock = defineComponent({
  name: "SnippetCardBlock",
  description: "Grid of compact key/value fact cards",
  props: z.object({
    items: z.array(SnippetCardItem.ref),
  }),
  component: noop,
})

const OverviewCardItem = defineComponent({
  name: "OverviewCardItem",
  description: "KPI overview card with delta badge and context detail",
  props: z.object({
    label: z.string(),
    value: z.union([z.string(), z.number()]),
    delta: z.string().optional(),
    detail: z.string().optional(),
    tone: Tone.optional(),
  }),
  component: noop,
})

const OverviewCardBlock = defineComponent({
  name: "OverviewCardBlock",
  description: "Responsive grid of KPI overview cards",
  props: z.object({
    items: z.array(OverviewCardItem.ref),
  }),
  component: noop,
})

const VisualCardItem = defineComponent({
  name: "VisualCardItem",
  description: "Image-first visual card with caption and optional tag/link",
  props: z.object({
    title: z.string(),
    image: z.string(),
    caption: z.string().optional(),
    tag: z.string().optional(),
    url: z.string().optional(),
  }),
  component: noop,
})

const VisualCardBlock = defineComponent({
  name: "VisualCardBlock",
  description: "Grid of image-first visual cards",
  props: z.object({
    items: z.array(VisualCardItem.ref),
  }),
  component: noop,
})

const EntityRow = defineComponent({
  name: "EntityRow",
  description: "Scoreboard, standings, or key/value row with optional rank and highlight",
  props: z.object({
    left: z.string(),
    right: z.union([z.string(), z.number()]),
    rank: z.union([z.string(), z.number()]).optional(),
    detail: z.string().optional(),
    highlight: z.boolean().optional(),
    tone: Tone.optional(),
  }),
  component: noop,
})

const EntityList = defineComponent({
  name: "EntityList",
  description: "Compact 2-column scoreboard / standings / summary table",
  props: z.object({
    items: z.array(EntityRow.ref),
    title: z.string().optional(),
    footer: z.string().optional(),
  }),
  component: noop,
})

// ── Charts, Breakdown, Diagrams & Sketch ──

const Series = defineComponent({
  name: "Series",
  description: "Named numeric data series for Chart",
  props: z.object({
    name: z.string(),
    values: z.array(z.number()),
  }),
  component: noop,
})

const Chart = defineComponent({
  name: "Chart",
  description:
    "Native ECharts 6 SVG chart supporting all 15 variants: bar, stacked-bar, horizontal-bar, line, area, stacked-area, pie, donut, radial-bar, radar, scatter, funnel, gauge, treemap, sparkline. Supports live hover tooltips, clickable legends, and smooth in-place animation on $state updates.",
  props: z.object({
    variant: ChartVariant,
    labels: z.array(z.string()),
    series: z.array(Series.ref),
    title: z.string().optional(),
    unit: z.string().optional(),
    palette: Palette.optional(),
  }),
  component: noop,
})

const BreakdownItem = defineComponent({
  name: "BreakdownItem",
  description: "Single segment row in a Breakdown stacked bar",
  props: z.object({
    label: z.string(),
    value: z.number(),
    note: z.string().optional(),
  }),
  component: noop,
})

const Breakdown = defineComponent({
  name: "Breakdown",
  description: "Stacked proportional split bar with live percentages and total",
  props: z.object({
    items: z.array(BreakdownItem.ref),
    title: z.string().optional(),
    unit: z.string().optional(),
    palette: Palette.optional(),
  }),
  component: noop,
})

const Diagram = defineComponent({
  name: "Diagram",
  description: "Mermaid diagram rendered via Pele engine with optional hand-drawn Rough.js style",
  props: z.object({
    source: z.string(),
    title: z.string().optional(),
    palette: Palette.optional(),
    handDrawn: z.boolean().optional(),
  }),
  component: noop,
})

const Sketch = defineComponent({
  name: "Sketch",
  description:
    "Direct Rough.js hand-drawn SVG whiteboard. Each element object uses kind: rect(x,y,w,h,label?), circle(x,y,d,label?), ellipse(x,y,w,h,label?), line/arrow(x1,y1,x2,y2,label?), polygon/curve(points), path(d), or text(x,y,text).",
  props: z.object({
    elements: z.array(z.record(z.string(), z.unknown())),
    title: z.string().optional(),
    width: z.number().optional(),
    height: z.number().optional(),
    roughness: z.number().optional(),
    palette: Palette.optional(),
  }),
  component: noop,
})

const MapRegion = z.enum(["auto", "world", "europe", "americas", "north-america", "south-america", "asia", "africa", "oceania"])
const MapTone = z.enum(["neutral", "accent", "good", "warn", "bad"])

const MapMarker = defineComponent({
  name: "MapMarker",
  description: "Interactive geographic pin on a Map with optional value, detail, tone, live pulse ring, and click action",
  props: z.object({
    lat: z.number(),
    lon: z.number(),
    label: z.string(),
    value: z.union([z.string(), z.number()]).optional(),
    detail: z.string().optional(),
    tone: MapTone.optional(),
    pulse: z.boolean().optional(),
    action: action().optional(),
  }),
  component: noop,
})

const MapRoute = defineComponent({
  name: "MapRoute",
  description: "Curved great-circle route arc between two coordinates on a Map",
  props: z.object({
    fromLat: z.number(),
    fromLon: z.number(),
    toLat: z.number(),
    toLon: z.number(),
    label: z.string().optional(),
    tone: MapTone.optional(),
    dashed: z.boolean().optional(),
  }),
  component: noop,
})

const MapHighlight = defineComponent({
  name: "MapHighlight",
  description: "Country fill highlight on a Map by country name or ISO-2 code (e.g. 'Portugal', 'PT', 'US', 'Japan')",
  props: z.object({
    country: z.string(),
    label: z.string().optional(),
    value: z.union([z.string(), z.number()]).optional(),
    tone: MapTone.optional(),
  }),
  component: noop,
})

const Map = defineComponent({
  name: "Map",
  description:
    "Native interactive Natural Earth vector world/regional map with hover tooltips, clickable pins (MapMarker), curved geodesic routes (MapRoute), country choropleth highlights (MapHighlight), auto-fit framing, and zoom/pan controls.",
  props: z.object({
    markers: z.array(MapMarker.ref).optional(),
    routes: z.array(MapRoute.ref).optional(),
    highlights: z.array(MapHighlight.ref).optional(),
    region: MapRegion.optional(),
    title: z.string().optional(),
    subtitle: z.string().optional(),
    palette: Palette.optional(),
  }),
  component: noop,
})

// ── Tables, Lists, Steps, Progress & Follow-ups ──

const Table = defineComponent({
  name: "Table",
  description: "Sortable, searchable data table. Columns are strings or { label, align?: 'start'|'end' }. Rows are 2D arrays of strings/numbers or { text, url?, tone? }.",
  props: z.object({
    columns: z.array(z.union([z.string(), z.object({ label: z.string(), align: z.enum(["start", "end"]).optional() })])),
    rows: z.array(z.array(z.union([z.string(), z.number(), z.object({ text: z.string(), url: z.string().optional(), tone: Tone.optional() })]))),
    title: z.string().optional(),
    searchable: z.boolean().optional(),
  }),
  component: noop,
})

const EditableTable = defineComponent({
  name: "EditableTable",
  description:
    "Inline editable spreadsheet table bound to $state. Columns: [{ key, header, type?: 'text'|'number'|'select', options?: string[] }]. Rows: array of objects matching column keys. Editing cells updates $state immediately in 0ms.",
  props: z.object({
    columns: z.array(
      z.object({
        key: z.string(),
        header: z.string(),
        type: z.enum(["text", "number", "select"]).optional(),
        options: z.array(z.string()).optional(),
      }),
    ),
    rows: reactive(z.array(z.record(z.string(), z.unknown()))),
    title: z.string().optional(),
    saveLabel: z.string().optional(),
    onSave: action().optional(),
  }),
  component: noop,
})

const ListItem = defineComponent({
  name: "ListItem",
  description: "Row inside ListBlock; clickable when action or url is provided",
  props: z.object({
    label: z.string(),
    detail: z.string().optional(),
    value: z.union([z.string(), z.number()]).optional(),
    tag: z.string().optional(),
    tone: Tone.optional(),
    action: action().optional(),
    url: z.string().optional(),
  }),
  component: noop,
})

const ListBlock = defineComponent({
  name: "ListBlock",
  description: "Searchable list of items with optional badges, values, links, or interactive actions",
  props: z.object({
    items: z.array(ListItem.ref),
    title: z.string().optional(),
    searchable: z.boolean().optional(),
  }),
  component: noop,
})

const StepItem = defineComponent({
  name: "StepItem",
  description: "Checklist step item",
  props: z.object({
    label: z.string(),
    state: z.enum(["pending", "active", "done", "failed", "skipped"]).optional(),
    detail: z.string().optional(),
  }),
  component: noop,
})

const Steps = defineComponent({
  name: "Steps",
  description: "Interactive checklist; users can tick items locally in 0ms with a live done/total counter",
  props: z.object({
    items: z.array(StepItem.ref),
    title: z.string().optional(),
  }),
  component: noop,
})

const Progress = defineComponent({
  name: "Progress",
  description: "Horizontal progress bar (value 0..1)",
  props: z.object({
    label: z.string(),
    value: z.number().optional(),
    detail: z.string().optional(),
    state: z.enum(["active", "done", "failed"]).optional(),
  }),
  component: noop,
})

const FollowUpItem = defineComponent({
  name: "FollowUpItem",
  description: "One-tap suggested follow-up prompt",
  props: z.object({
    label: z.string(),
    prompt: z.string().optional(),
  }),
  component: noop,
})

const FollowUpBlock = defineComponent({
  name: "FollowUpBlock",
  description: "Row of one-tap follow-up suggestions that send to the assistant",
  props: z.object({
    items: z.array(FollowUpItem.ref),
  }),
  component: noop,
})

// ── Native 0ms Interactive Controls (all reactive via $state!) ──

const OptionCard = defineComponent({
  name: "OptionCard",
  description: "Selectable visual option card inside OptionCards",
  props: z.object({
    value: z.string(),
    title: z.string(),
    subtitle: z.string().optional(),
    badge: z.string().optional(),
  }),
  component: noop,
})

const OptionCards = defineComponent({
  name: "OptionCards",
  description: "Interactive selectable option cards bound to a $state variable (single or multi select). Tapping updates $state in 0ms to dynamically recompute HeroMetrics, Callouts, Charts, and views.",
  props: z.object({
    items: z.array(OptionCard.ref),
    value: reactive(z.union([z.string(), z.array(z.string())])),
    multiple: z.boolean().optional(),
    columns: z.number().optional(),
  }),
  component: noop,
})

const ChipItem = defineComponent({
  name: "ChipItem",
  description: "Selectable pill option inside Chips",
  props: z.object({
    value: z.string(),
    label: z.string(),
  }),
  component: noop,
})

const Chips = defineComponent({
  name: "Chips",
  description: "Compact selectable filter pills bound to $state (great for driving @Filter/@Sort or switching categories in 0ms)",
  props: z.object({
    items: z.array(ChipItem.ref),
    value: reactive(z.union([z.string(), z.array(z.string())])),
    multiple: z.boolean().optional(),
  }),
  component: noop,
})

const Button = defineComponent({
  name: "Button",
  description: "Action button supporting @Set, @Reset, @Copy, @OpenUrl, @ToAssistant, or Action([...])",
  props: z.object({
    label: z.string(),
    action: action(),
    emphasis: z.enum(["primary", "default", "quiet"]).optional(),
  }),
  component: noop,
})

const Buttons = defineComponent({
  name: "Buttons",
  description: "Horizontal row of Button actions",
  props: z.object({
    items: z.array(Button.ref),
  }),
  component: noop,
})

const TextField = defineComponent({
  name: "TextField",
  description: "Text or numeric input bound reactively to $state",
  props: z.object({
    label: z.string(),
    value: reactive(z.union([z.string(), z.number()])),
    placeholder: z.string().optional(),
    multiline: z.boolean().optional(),
  }),
  component: noop,
})

const SelectOption = z.union([z.string(), z.object({ value: z.string(), label: z.string() })])

const Select = defineComponent({
  name: "Select",
  description: "Native dropdown select bound reactively to $state",
  props: z.object({
    label: z.string(),
    options: z.array(SelectOption),
    value: reactive(z.string()),
    placeholder: z.string().optional(),
  }),
  component: noop,
})

const Toggle = defineComponent({
  name: "Toggle",
  description: "Native switch toggle bound reactively to boolean $state",
  props: z.object({
    label: z.string(),
    value: reactive(z.boolean()),
    detail: z.string().optional(),
  }),
  component: noop,
})

const Slider = defineComponent({
  name: "Slider",
  description: "Native slider bound reactively to numeric $state",
  props: z.object({
    label: z.string(),
    value: reactive(z.number()),
    min: z.number(),
    max: z.number(),
    step: z.number().optional(),
    unit: z.string().optional(),
  }),
  component: noop,
})

const DatePicker = defineComponent({
  name: "DatePicker",
  description: "Native date picker bound reactively to ISO date string $state",
  props: z.object({
    label: z.string(),
    value: reactive(z.string()),
  }),
  component: noop,
})

// ── Recursive Containers ──

const AnyChild = z.any()

const CompositeCardItem = defineComponent({
  name: "CompositeCardItem",
  description: "Rich entity/product/plan comparison card with header, arbitrary body components, optional footer metric, and CTA button",
  props: z.object({
    title: z.string(),
    subtitle: z.string().optional(),
    badge: z.string().optional(),
    body: z.array(AnyChild),
    footerMetric: z.string().optional(),
    actionLabel: z.string().optional(),
    action: action().optional(),
  }),
  component: noop,
})

const CompositeCardBlock = defineComponent({
  name: "CompositeCardBlock",
  description: "Responsive grid of rich CompositeCardItem comparison cards",
  props: z.object({
    items: z.array(CompositeCardItem.ref),
  }),
  component: noop,
})

const Stack = defineComponent({
  name: "Stack",
  description: "Composable vertical or horizontal layout container",
  props: z.object({
    children: z.array(AnyChild),
    direction: z.enum(["column", "row"]).optional(),
    gap: z.enum(["sm", "md", "lg"]).optional(),
    wrap: z.boolean().optional(),
  }),
  component: noop,
})

const Grid = defineComponent({
  name: "Grid",
  description: "Responsive multi-column grid (2, 3, or 4 columns)",
  props: z.object({
    children: z.array(AnyChild),
    columns: z.number().optional(),
  }),
  component: noop,
})

const Carousel = defineComponent({
  name: "Carousel",
  description: "Horizontal scrollable snap-carousel of slides (each slide is an array of child components)",
  props: z.object({
    slides: z.array(z.array(AnyChild)),
  }),
  component: noop,
})

const TabItem = defineComponent({
  name: "TabItem",
  description: "Single tab panel inside Tabs",
  props: z.object({
    value: z.string(),
    label: z.string(),
    content: z.array(AnyChild),
    badge: z.string().optional(),
  }),
  component: noop,
})

const Tabs = defineComponent({
  name: "Tabs",
  description: "Native segmented tabs for 0ms multi-view switching",
  props: z.object({
    items: z.array(TabItem.ref),
    active: reactive(z.string().optional()),
  }),
  component: noop,
})

const SectionItem = defineComponent({
  name: "SectionItem",
  description: "Collapsible or flat section inside SectionBlock",
  props: z.object({
    value: z.string(),
    title: z.string(),
    content: z.array(AnyChild),
    subtitle: z.string().optional(),
  }),
  component: noop,
})

const SectionBlock = defineComponent({
  name: "SectionBlock",
  description: "Group of accordion sections that reveal progressively as they stream",
  props: z.object({
    sections: z.array(SectionItem.ref),
    foldable: z.boolean().optional(),
  }),
  component: noop,
})

const Disclosure = defineComponent({
  name: "Disclosure",
  description: "Single native collapsible drill-down panel",
  props: z.object({
    title: z.string(),
    content: z.array(AnyChild),
    subtitle: z.string().optional(),
    defaultOpen: z.boolean().optional(),
  }),
  component: noop,
})

const Modal = defineComponent({
  name: "Modal",
  description: "Button that opens a native frosted modal dialog for deep drill-downs or inspectors",
  props: z.object({
    triggerLabel: z.string(),
    title: z.string(),
    content: z.array(AnyChild),
    description: z.string().optional(),
    emphasis: z.enum(["primary", "default", "quiet"]).optional(),
  }),
  component: noop,
})

const Card = defineComponent({
  name: "Card",
  description:
    "Root generative UI container. Pass children array, optional title, optional palette preset ('gruvbox'|'rose-pine'|'catppuccin'|'vivid'|'nord'|'tokyo-night'|'dracula'|'solarized'|'monochrome' or hex array), and optional sources ([{ title, sourceName?, url? }]).",
  props: z.object({
    children: z.array(AnyChild),
    title: z.string().optional(),
    palette: Palette.optional(),
    sources: z.array(SourceSchema).optional(),
  }),
  component: noop,
})

export const tockOpenUIComponentGroups: ComponentGroup[] = [
  {
    name: "Root & Layout",
    components: ["Card", "Stack", "Grid", "Carousel", "Tabs", "TabItem", "SectionBlock", "SectionItem", "Disclosure", "Modal", "Separator"],
    notes: [
      "- Always start with `root = Card([...], title?, palette?, sources?)` so forward references stream top-down with shaped skeletons.",
      "- Use `Grid([a, b], 2)` for side-by-side visuals and `Carousel([[a, b], [c, d]])` for horizontal swipeable cards.",
      "- Prefer `Tabs`, `Disclosure`, and `Modal` to keep rich dashboards crisp and scannable.",
    ],
  },
  {
    name: "Hero & Editorial Cards",
    components: [
      "HeroMetric",
      "Stats",
      "StatItem",
      "SnippetCardBlock",
      "SnippetCardItem",
      "OverviewCardBlock",
      "OverviewCardItem",
      "CompositeCardBlock",
      "CompositeCardItem",
      "VisualCardBlock",
      "VisualCardItem",
      "EntityList",
      "EntityRow",
      "CardHeader",
      "InlineHeader",
      "TextContent",
      "Callout",
      "TagBlock",
      "Tag",
      "CodeBlock",
      "Image",
      "ImageGallery",
    ],
    notes: [
      "- Use `HeroMetric` for a big editorial headline figure with live delta and strikethrough comparison when state changes.",
      "- Use `EntityList` with `EntityRow` (set highlight=true on the focus row) for scoreboards, rankings, and standings.",
    ],
  },
  {
    name: "Charts, Maps, Diagrams & Sketch",
    components: ["Chart", "Series", "Breakdown", "BreakdownItem", "Map", "MapMarker", "MapRoute", "MapHighlight", "Diagram", "Sketch"],
    notes: [
      "- `Chart` supports 15 native SVG variants: bar, stacked-bar, horizontal-bar, line, area, stacked-area, pie, donut, radial-bar, radar, scatter, funnel, gauge, treemap, sparkline.",
      "- Bind chart `Series` values to `$state` expressions so toggling `OptionCards` or `Chips` animates charts in place in 0ms!",
      "- Use `Map` with `MapMarker`, `MapRoute`, and `MapHighlight` for geographic data, cities, flight/network routes, and country comparisons; markers support `action` (e.g. `@Set($city, \"lisbon\")`) to drive the rest of the card!",
      "- Use `Diagram` for Mermaid architecture/sequence/flowcharts (`handDrawn=true` for sketch style) and `Sketch` for freehand Rough.js diagrams.",
    ],
  },
  {
    name: "Native 0ms Interactive Controls",
    components: [
      "OptionCards",
      "OptionCard",
      "Chips",
      "ChipItem",
      "Button",
      "Buttons",
      "TextField",
      "Select",
      "Toggle",
      "Slider",
      "DatePicker",
      "EditableTable",
      "Table",
      "ListBlock",
      "ListItem",
      "Steps",
      "StepItem",
      "Progress",
      "FollowUpBlock",
      "FollowUpItem",
    ],
    notes: [
      "- Declare `$state` variables at the top (e.g. `$regime = \"standard\"`, `$tier = \"all\"`) and bind them to `OptionCards`, `Chips`, `Toggle`, `Slider`, `Select`, `TextField`, or `EditableTable` for instant 0ms recalculation with zero LLM round-trip!",
      "- Use `OptionCards` for rich visual scenario/regime/plan pickers (much better than sliders for discrete choices).",
      "- Use `Chips` + `@Filter` / `@Sort` / ternaries to filter tables, lists, and charts dynamically on the client.",
      "- Use `FollowUpBlock` at the bottom of visual answers to offer 2-3 one-tap follow-up prompts.",
    ],
  },
]

let cachedLibrary: Library | undefined

/** Lazily instantiates the OpenUI library inside a handler/render (Cloudflare Workers forbids random UUIDs in global scope). */
export function getTockOpenUILibrary(): Library {
  if (!cachedLibrary) {
    cachedLibrary = createLibrary({
      root: "Card",
      componentGroups: tockOpenUIComponentGroups,
      functions: tockOpenUIFunctions,
      actions: tockOpenUIActions,
      components: [
        Card,
        Stack,
        Grid,
        Carousel,
        Tabs,
        TabItem,
        SectionBlock,
        SectionItem,
        Disclosure,
        Modal,
        Separator,
        CardHeader,
        InlineHeader,
        TextContent,
        Callout,
        TagBlock,
        Tag,
        CodeBlock,
        Image,
        ImageGallery,
        HeroMetric,
        Stats,
        StatItem,
        SnippetCardBlock,
        SnippetCardItem,
        OverviewCardBlock,
        OverviewCardItem,
        CompositeCardBlock,
        CompositeCardItem,
        VisualCardBlock,
        VisualCardItem,
        EntityList,
        EntityRow,
        Chart,
        Series,
        Breakdown,
        BreakdownItem,
        Diagram,
        Sketch,
        Map,
        MapMarker,
        MapRoute,
        MapHighlight,
        Table,
        EditableTable,
        ListBlock,
        ListItem,
        Steps,
        StepItem,
        Progress,
        FollowUpBlock,
        FollowUpItem,
        OptionCards,
        OptionCard,
        Chips,
        ChipItem,
        Button,
        Buttons,
        TextField,
        Select,
        Toggle,
        Slider,
        DatePicker,
      ],
    })
  }
  return cachedLibrary
}

const EXAMPLE_REACTIVE_COMPARISON = [
  "```openui",
  '$regime = "standard"',
  'tax = $regime == "ifici" ? 42600 : 101400',
  "savings = 101400 - tax",
  'root = Card([hero, opts, note, chart, nextSteps], "Lisbon Tax Comparison", "tokyo-night", [{ title: "Portugal IFICI Tax Guide", sourceName: "AT Portugal" }])',
  'hero = HeroMetric("Estimated annual tax", @FormatCurrency(tax, "EUR"), $regime == "ifici" ? "-58%" : null, "per year", $regime == "ifici" ? "€101,400" : null, $regime == "ifici" ? "good" : "neutral", "Computed live from selected tax regime")',
  "opts = OptionCards([o1, o2], $regime)",
  'o1 = OptionCard("standard", "Standard rates", "Up to 48% progressive")',
  'o2 = OptionCard("ifici", "IFICI regime", "20% flat, 10 yrs", "Recommended")',
  'note = savings > 0 ? Callout(@Concat(["You keep ", @FormatCurrency(savings, "EUR"), " more each year under IFICI."]), "Annual savings", "good") : Callout("Tap IFICI regime to compare flat-rate savings.", "Interactive comparison", "neutral")',
  'chart = Chart("bar", ["Standard", "IFICI"], [Series("Annual Tax", [101400, 42600])], "Tax by Regime", "EUR")',
  'nextSteps = FollowUpBlock([FollowUpItem("Check IFICI eligibility rules"), FollowUpItem("Compare Dubai vs Lisbon living costs")])',
  "```",
].join("\n")

const EXAMPLE_MULTI_TAB_OBSERVATORY = [
  "```openui",
  '$tier = "all"',
  '$showTrace = false',
  'root = Card([kpis, toolbar, traceNote, tabs], "Edge Runtime Observatory", "rose-pine")',
  'kpis = Stats([StatItem("p50 Latency", "14 ms", "-2 ms vs 1h", "good", "Median across 312 PoPs"), StatItem("Cache Hit", "94.2%", "12.4k req/s", "good"), StatItem("Error Rate", "0.04%", "5xx only", "neutral")])',
  'toolbar = Buttons([Button($showTrace ? "Hide Trace" : "Live Trace", @Set($showTrace, !$showTrace), "primary"), Button("Copy Deploy", @Copy("bun run deploy --env prod"), "quiet")])',
  'traceNote = $showTrace ? Callout("Sampling 1,000 spans/s across iad · sfo · hnd.", "Live Trace Active", "good") : null',
  "tabs = Tabs([tMetrics, tArch])",
  'tMetrics = TabItem("metrics", "Metrics", [Grid([cArea, cGauge], 2)], "Live")',
  'cArea = Chart("area", ["00:00", "02:00", "04:00", "06:00"], [Series("p50", [16, 15, 13, 14]), Series("p95", [112, 128, 104, 96])], "Latency", "ms")',
  'cGauge = Chart("gauge", ["Cache Hit"], [Series("Hit Rate", [94.2])], "Cache Hit", "%")',
  'tArch = TabItem("arch", "Architecture", [Diagram("flowchart LR\\n  Browser --> Worker --> DO --> SQLite", "Request Flow", "rose-pine", true)])',
  "```",
].join("\n")

let cachedPrompt: string | undefined

/** Auto-generated OpenUI Lang system prompt for Tock's full generative UI engine. */
export function describeOpenUICatalog(): string {
  if (cachedPrompt) return cachedPrompt
  const base = getTockOpenUILibrary().prompt({
    inlineMode: true,
    bindings: true,
    builtinFunctions: true,
    preamble: [
      "## Interactive Generative UI (`openui` fenced blocks)",
      "When an answer benefits from interactive exploration, comparisons, calculators, dashboards, charts, scoreboards, diagrams, sketches, tables, or structured cards, emit a fenced ` ```openui ` block directly in your reply! It streams token-by-token with shaped skeletons and executes `$state` expressions locally in 0ms.",
      "- NEVER dump raw JSON for UI. Always use concise ` ```openui ` lines with `root = Card([...])` declared near the top so blocks reveal top-down smoothly.",
      "- Make UIs genuinely interactive with `$state`, `OptionCards`, `Chips`, `Tabs`, `Disclosure`, `Modal`, `EditableTable`, `Steps`, `@Filter`, `@Sort`, `@Set`, `@Copy`, and `@ToAssistant` — not just static summaries or only sliders.",
      "- Use `html_preview` + `html_render` ONLY for bespoke freeform canvas/physics/WebGL/custom interactive simulations that cannot be expressed with OpenUI components.",
      "- Never use OpenUI for approvals, secrets, or permissions; use `ask_owner` and `request_secret`.",
    ].join("\n"),
    examples: [EXAMPLE_REACTIVE_COMPARISON, EXAMPLE_MULTI_TAB_OBSERVATORY],
    additionalRules: [
      "Always wrap OpenUI Lang inside a ```openui ... ``` fenced code block. You may add 1-2 short sentences of prose before or after the fence.",
      "Declare `$variables` first, then `root = Card(...)` referencing statement ids defined below — this enables exact-shape streaming skeletons.",
      "Use `$var = default` ONLY for mutable user state (inputs, OptionCards, Chips, Tabs, @Set targets). Use plain identifiers (`tax = $regime == ...`) for derived reactive values so they recompute automatically whenever `$var` changes!",
      "Keep layouts clean, airy, and editorial: prefer HeroMetric + OptionCards + 1-2 focused visuals over cluttered stacked boxes. Use Tabs or Modal when showing multiple views.",
      "Inside `Card`, pass `palette` ('gruvbox', 'rose-pine', 'catppuccin', 'vivid', 'nord', 'tokyo-night', 'dracula', 'solarized', 'monochrome', or `#rrggbb` array) to harmonize all charts, maps, diagrams, sketches, and accents.",
      "For live dashboards that poll or mutate Tock data without a new chat turn, use `data = Query(toolName, argsObj, defaultData, refreshSeconds?)` and `save = Mutation(toolName, argsObj)` triggered by `Button(..., @Run(save))` or `Action([@Run(save), @Run(data)])`. Built-in tools: `system_status`, `tasks_list`, `task_create`, `task_update`, `routines_list`, `routine_toggle`, `memory_search`, `sessions_list`, `files_list`, `deliverables_list`, `skills_list`, `mcp_servers_list`, and `mcp:<server>:<tool>` for connected MCP servers.",
    ],
  })
  cachedPrompt = base
  return base
}
