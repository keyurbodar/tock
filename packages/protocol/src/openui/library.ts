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
  description: "Single KPI tile inside Stats (optional inline sparkline trend)",
  props: z.object({
    label: z.string(),
    value: z.union([z.string(), z.number()]),
    detail: z.string().optional(),
    tone: Tone.optional(),
    hint: z.string().optional(),
    trend: z.array(z.number()).optional(),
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
  description: "Scoreboard, booking, or key/value row with optional circular badge, rank, and highlight",
  props: z.object({
    left: z.string(),
    right: z.union([z.string(), z.number()]),
    rank: z.union([z.string(), z.number()]).optional(),
    detail: z.string().optional(),
    highlight: z.boolean().optional(),
    tone: Tone.optional(),
    badge: z.string().optional(),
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
    "Interactive ECharts SVG chart (bar|stacked-bar|horizontal-bar|line|area|stacked-area|pie|donut|radial-bar|radar|scatter|funnel|gauge|treemap|sparkline). Supports $state cross-filtering via selected and dashed target reference line.",
  props: z.object({
    variant: ChartVariant,
    labels: z.array(z.string()),
    series: z.array(Series.ref),
    title: z.string().optional(),
    unit: z.string().optional(),
    palette: Palette.optional(),
    selected: reactive(z.string().optional()),
    target: z.number().optional(),
    targetLabel: z.string().optional(),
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
    "Hand-drawn Rough.js SVG whiteboard. Elements use kind: rect, circle, ellipse, line, arrow, polygon, curve, path, or text.",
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
  description: "Inline editable spreadsheet table bound to $state. Columns: [{ key, header, type?: 'text'|'number'|'select', options? }].",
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
  description: "Selectable option rows/cards bound to $state (single or multi select); updates reactive views in 0ms.",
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
  description: "Compact filter pills bound to $state for 0ms category switching or @Filter/@Sort.",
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
  description: "Text or numeric input bound reactively to $state with optional inline validation",
  props: z.object({
    label: z.string(),
    value: reactive(z.union([z.string(), z.number()])),
    placeholder: z.string().optional(),
    multiline: z.boolean().optional(),
    required: z.boolean().optional(),
    pattern: z.string().optional(),
    errorMessage: z.string().optional(),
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
    "Unified surface container (use alone as root, or compose multiple Cards inside Stack/Grid). Optional title, palette ('gruvbox'|'rose-pine'|'catppuccin'|'vivid'|'nord'|'tokyo-night'|'dracula'|'solarized'|'monochrome' or hex array), and sources.",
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
      "- Choose layout dynamically from the content: one unified `root = Card([...], title?)` for a cohesive snapshot/calculator, or `root = Stack([Card(...), Card(...)])` / `Grid([Card(...), Card(...)], 2)` when separate cards read cleaner.",
      "- Inside a `Card`, children render flush with crisp hairline dividers — keep sections tight and scannable; use `Tabs`, `Disclosure`, or `Modal` for secondary depth.",
    ],
  },
  {
    name: "Hero & Editorial",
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
      "- Prefer `Stats` + `Progress` + `Table`/`EntityList` inside a `Card` for compact summaries; use `HeroMetric` for a single headline figure that responds to `$state`.",
    ],
  },
  {
    name: "Charts, Diagrams & Sketch",
    components: ["Chart", "Series", "Breakdown", "BreakdownItem", "Diagram", "Sketch"],
    notes: [
      "- Drive ONE `Chart` reactively from `$state` expressions (e.g. `Chart($variant, ...)` or ternary series) rather than duplicating 10 separate chart definitions — charts morph smoothly in place!",
      "- Use `Diagram` for Mermaid flows (`handDrawn=true` for sketch style) and `Sketch` for Rough.js illustrations.",
    ],
  },
  {
    name: "Interactive Controls & Data",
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
      "- Declare 1–3 `$state` variables at the top, bind them to `OptionCards`, `Chips`, `Toggle`, `Slider`, `Select`, `TextField`, or `EditableTable`, and compute derived values with plain identifiers for 0ms local updates.",
      "- Add `FollowUpBlock` only when 2–3 next prompts add genuine value.",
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

const EXAMPLE_REACTIVE_CARD = [
  "```openui",
  '$regime = "standard"',
  'tax = $regime == "ifici" ? 42600 : 101400',
  'root = Card([hero, opts, chart], "Lisbon Tax Comparison", "tokyo-night")',
  'hero = HeroMetric("Estimated annual tax", @FormatCurrency(tax, "EUR"), $regime == "ifici" ? "-58%" : null, "per year", $regime == "ifici" ? "€101,400" : null, $regime == "ifici" ? "good" : "neutral")',
  "opts = OptionCards([OptionCard(\"standard\", \"Standard\", \"Up to 48% progressive\"), OptionCard(\"ifici\", \"IFICI\", \"20% flat, 10 yrs\", \"Best\")], $regime, false, 2)",
  'chart = Chart("bar", ["Standard", "IFICI"], [Series("Annual Tax", [101400, 42600])], "Tax by Regime", "EUR")',
  "```",
].join("\n")

const EXAMPLE_DYNAMIC_MULTI_CARD = [
  "```openui",
  '$view = "all"',
  "root = Stack([snapshot, actions])",
  'snapshot = Card([kpis, goal, tbl], "Weekly Snapshot")',
  'kpis = Stats([StatItem("Followers", "2,150", null, "good"), StatItem("This week", "+13%"), StatItem("Posts", 74)])',
  'goal = Progress("Goal of 3,000 followers", 0.72)',
  'tbl = Table(["Account", { label: "Followers", align: "end" }, { label: "Change", align: "end" }], [["basehub", "2,150", "+250"], ["robinhub", "1,420", "+120"], ["AlonBase", "990", "+80"]])',
  'actions = Card([steps], "Next Steps")',
  'steps = Steps([StepItem("Publish recap thread", "done"), StepItem("Audit top referrers", "pending")])',
  "```",
].join("\n")

const COMPACT_CATALOG_PROMPT = [
  "## Interactive Generative UI (` ```openui ` fenced blocks)",
  "Emit a fenced ` ```openui ` block whenever comparisons, metrics, calculators, charts, tables, checklists, bookings, or interactive pickers read better visually than plain text. Put short prose outside the fence (renders in a normal reply bubble); keep inside-card text ultra-crisp (1 short line).",
  "",
  "### Syntax & Rules",
  "- Line-oriented positional assignments (`id = Component(arg1, arg2, ...)`). Hoist `root = ...` on lines 2–4 right after 1–3 `$state` declarations so blocks stream top-down cleanly.",
  "- Mutable user state ONLY uses `$var = default` (bound to inputs, `OptionCards`, `Chips`, `Tabs`, `Chart.selected`, or `@Set`). Derived values use plain identifiers (`tax = $regime == \"ifici\" ? 42600 : 101400`) and recompute in 0ms.",
  "- Dynamic layout: use ONE `root = Card([...], title?, palette?, sources?)` when cohesive, or `root = Stack([Card(...), Card(...)])` / `Grid([Card(...), Card(...)], 2)` when separate cards read better. Inside `Card`, children sit flush with hairline dividers.",
  "- Drive ONE reactive `Chart`/`HeroMetric` via `$state` expressions instead of duplicating branches. Use `html_preview`+`html_render` only for custom canvas/WebGL/physics sims. Never use OpenUI for approvals/secrets (`ask_owner`/`request_secret`).",
  "",
  "### Components (positional args; omit trailing optionals or pass `null`)",
  "- Layout: `Card(children, title?, palette?, sources?)` · `Stack(children, direction?:'column'|'row', gap?:'sm'|'md'|'lg', wrap?)` · `Grid(children, columns?:2|3|4)` · `Carousel(slides)` · `Tabs(items, active?:$str)` + `TabItem(value, label, content, badge?)` · `SectionBlock(sections, foldable?)` + `SectionItem(value, title, content, subtitle?)` · `Disclosure(title, content, subtitle?, defaultOpen?)` · `Modal(triggerLabel, title, content, description?, emphasis?)` · `Separator()`",
  "- Editorial & KPI: `HeroMetric(label, value, delta?, subtitle?, comparison?, tone?, hint?)` · `Stats(items)` + `StatItem(label, value, detail?, tone?, hint?, trend?:number[])` · `EntityList(items, title?, footer?)` + `EntityRow(left, right, rank?, detail?, highlight?, tone?, badge?)` · `Progress(label, value?:0..1, detail?, state?:'active'|'done'|'failed')` · `Callout(text, title?, tone?)` · `TextContent(text, role?:'body'|'subtle'|'label'|'lead')` · `CardHeader(title, subtitle?, badge?)` · `InlineHeader(title, description?)` · `TagBlock(tags)` + `Tag(label, tone?)` · `SnippetCardBlock(items)` + `SnippetCardItem(label, value, subtitle?, tone?)` · `OverviewCardBlock(items)` + `OverviewCardItem(label, value, delta?, detail?, tone?)` · `CompositeCardBlock(items)` + `CompositeCardItem(title, subtitle?, badge?, body, footerMetric?, actionLabel?, action?)` · `VisualCardBlock(items)` + `VisualCardItem(title, image, caption?, tag?, url?)` · `CodeBlock(code, language?)` · `Image(src, alt, caption?)` · `ImageGallery(images)`",
  "- Charts & Diagrams: `Chart(variant, labels, series, title?, unit?, palette?, selected?:$str, target?:num, targetLabel?)` + `Series(name, values)` — variants: `bar|stacked-bar|horizontal-bar|line|area|stacked-area|pie|donut|radial-bar|radar|scatter|funnel|gauge|treemap|sparkline` (clicking a bar/slice updates `selected` in 0ms; `target` draws a dashed goal line!) · `Breakdown(items, title?, unit?, palette?)` + `BreakdownItem(label, value, note?)` · `Diagram(source, title?, palette?, handDrawn?)` · `Sketch(elements, title?, width?, height?, roughness?, palette?)`",
  "- Interactive & Data: `OptionCards(items, value:$str|$str[], multiple?, columns?)` + `OptionCard(value, title, subtitle?, badge?)` · `Chips(items, value:$str|$str[], multiple?)` + `ChipItem(value, label)` · `Buttons(items)` + `Button(label, action, emphasis?:'primary'|'default'|'quiet')` · `TextField(label, value:$str|$num, placeholder?, multiline?, required?, pattern?, errorMessage?)` · `Select(label, options, value:$str, placeholder?)` · `Toggle(label, value:$bool, detail?)` · `Slider(label, value:$num, min, max, step?, unit?)` · `DatePicker(label, value:$str)` · `Table(columns, rows, title?, searchable?)` · `EditableTable(columns, rows:$arr, title?, saveLabel?, onSave?)` · `ListBlock(items, title?, searchable?)` + `ListItem(label, detail?, value?, tag?, tone?, action?, url?)` · `Steps(items, title?)` + `StepItem(label, state?:'pending'|'active'|'done'|'failed'|'skipped', detail?)` · `FollowUpBlock(items)` + `FollowUpItem(label, prompt?)`",
  "- Tones: `'neutral'|'good'|'warn'|'bad'`. Palettes: `'gruvbox'|'rose-pine'|'catppuccin'|'vivid'|'nord'|'tokyo-night'|'dracula'|'solarized'|'monochrome'` or hex array. `TextContent`/`Callout` support inline `**bold**`, `*italic*`, `` `code` ``, `[text](url)`.",
  "",
  "### Functions, Actions & Live Data",
  "- Expressions & Functions: ternary `a ? b : c`, `@FormatCurrency(n, \"EUR\")`, `@FormatNumber(n, \"ms\")`, `@Percent(a, b)`, `@Concat([...])`, `@Filter(arr, field, op, val)`, `@Sort(arr, field, dir)`, `@Sum(arr, field?)`, `@Count(arr)`, `@Avg(arr, field?)`, `@Min`/`@Max`.",
  "- Actions: `@Set($var, expr)`, `@Reset($var?)`, `@Copy(text)`, `@OpenUrl(url)`, `@ToAssistant(msg)`, `@Run(stmt)`, `Action([a1, a2])`.",
  "- Live Tock tools (no chat turn): `q = Query(toolName, args, defaultData, refreshSec?)`, `m = Mutation(toolName, args)` via `@Run(m)`. Built-ins: `system_status`, `tasks_list`, `task_create`, `task_update`, `routines_list`, `routine_toggle`, `memory_search`, `sessions_list`, `files_list`, `deliverables_list`, `skills_list`, `mcp_servers_list`, `mcp:<server>:<tool>`.",
  "",
  "### Examples",
  EXAMPLE_REACTIVE_CARD,
  "",
  EXAMPLE_DYNAMIC_MULTI_CARD,
].join("\n")

/** Ultra-compact OpenUI Lang system prompt (~70% fewer input tokens than verbose schema dumps). */
export function describeOpenUICatalog(): string {
  return COMPACT_CATALOG_PROMPT
}
