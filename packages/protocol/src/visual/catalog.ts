import { defineCatalog, defineSchema } from "@json-render/core"
import { z } from "zod"

export const visualSchema = defineSchema(
  (s) => ({
    spec: s.object({
      root: s.string(),
      elements: s.record(
        s.object({
          type: s.ref("catalog.components"),
          props: s.propsOf("catalog.components"),
          children: s.array(s.string()),
          slots: { ...s.record(s.array(s.string())), ...s.optional() },
          visible: { ...s.any(), ...s.optional() },
          repeat: { ...s.any(), ...s.optional() },
        }),
      ),
    }),
    catalog: s.object({
      components: s.map({
        props: s.zod(),
        slots: s.array(s.string()),
        description: s.string(),
        example: s.any(),
      }),
      actions: s.map({
        params: s.zod(),
        description: s.string(),
      }),
    }),
  }),
  {
    builtInActions: [
      {
        name: "setState",
        description: "Set a value at a JSON Pointer path in visual state ({ statePath, value }).",
      },
      {
        name: "pushState",
        description: "Append a value to an array at a JSON Pointer path ({ statePath, value }).",
      },
      {
        name: "removeState",
        description: "Remove an array item at index from a JSON Pointer path ({ statePath, index }).",
      },
    ],
  },
)

const ToneEnum = z.enum(["neutral", "accent", "success", "warning", "danger"])
const StatusEnum = z.enum(["idle", "running", "syncing", "waiting", "success", "warning", "error"])
const StepStatusEnum = z.enum(["pending", "running", "completed", "failed", "skipped"])
const GapEnum = z.enum(["xs", "sm", "md", "lg"])
const DeltaToneEnum = z.enum(["up", "down", "neutral"])

const SeriesSpecSchema = z.object({
  key: z.string().min(1),
  label: z.string().optional(),
  color: z.string().optional(),
  dashed: z.boolean().optional(),
})

const DataRowSchema = z.record(z.string(), z.unknown())

const MetricItemSchema = z.object({
  label: z.string().min(1),
  value: z.union([z.number(), z.string()]),
  prefix: z.string().optional(),
  suffix: z.string().optional(),
  decimals: z.number().int().min(0).max(6).optional(),
  delta: z.string().optional(),
  deltaTone: DeltaToneEnum.optional(),
  caption: z.string().optional(),
  sparkline: z.array(z.number()).optional(),
  color: z.string().optional(),
})

export const visualCatalog = defineCatalog(visualSchema, {
  components: {
    // ── Layout & Composition ───────────────────────────────────────────────
    Card: {
      description: "Primary surface container with optional header, subtitle, badge, and footer.",
      slots: ["default"],
      props: z.object({
        title: z.string().optional(),
        subtitle: z.string().optional(),
        badge: z.string().optional(),
        badgeTone: ToneEnum.optional(),
        footer: z.string().optional(),
        padding: z.enum(["none", "sm", "md", "lg"]).optional(),
        interactive: z.boolean().optional(),
      }),
    },
    Stack: {
      description: "Flex stack container (vertical or horizontal) with gap and alignment.",
      slots: ["default"],
      props: z.object({
        direction: z.enum(["vertical", "horizontal"]).optional(),
        gap: GapEnum.optional(),
        align: z.enum(["start", "center", "end", "stretch"]).optional(),
        justify: z.enum(["start", "center", "end", "between"]).optional(),
        wrap: z.boolean().optional(),
      }),
    },
    Grid: {
      description: "Responsive multi-column grid (1-4 columns).",
      slots: ["default"],
      props: z.object({
        columns: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).optional(),
        gap: GapEnum.optional(),
      }),
    },
    Tabs: {
      description: "Tabbed view switching child TabPanel elements or indexed children.",
      slots: ["default"],
      props: z.object({
        tabs: z
          .array(
            z.object({
              id: z.string().min(1),
              label: z.string().min(1),
              badge: z.string().optional(),
            }),
          )
          .min(1),
        defaultTab: z.string().optional(),
        value: z.string().optional(),
        variant: z.enum(["pill", "underline"]).optional(),
      }),
    },
    TabPanel: {
      description: "Panel content inside Tabs matched by tabId.",
      slots: ["default"],
      props: z.object({
        tabId: z.string().min(1),
      }),
    },
    Accordion: {
      description: "Collapsible disclosure section with smooth motion height reveal.",
      slots: ["default"],
      props: z.object({
        title: z.string().min(1),
        subtitle: z.string().optional(),
        badge: z.string().optional(),
        defaultOpen: z.boolean().optional(),
      }),
    },
    Split: {
      description: "Responsive two-column split layout.",
      slots: ["default"],
      props: z.object({
        ratio: z.enum(["50/50", "60/40", "40/60", "70/30", "30/70"]).optional(),
        gap: z.enum(["sm", "md", "lg"]).optional(),
      }),
    },
    SectionHeader: {
      description: "Compact section title with optional eyebrow, subtitle, and status badge.",
      slots: [],
      props: z.object({
        title: z.string().min(1),
        subtitle: z.string().optional(),
        eyebrow: z.string().optional(),
        badge: z.string().optional(),
        badgeTone: ToneEnum.optional(),
      }),
    },
    Divider: {
      description: "Hairline horizontal separator with optional centered label.",
      slots: [],
      props: z.object({
        label: z.string().optional(),
        spacing: z.enum(["sm", "md", "lg"]).optional(),
      }),
    },

    // ── Live Status & Animation Primitives ─────────────────────────────────
    StatusBanner: {
      description:
        "Compact live-updating status strip with animated indicator, live elapsed timer, smooth phase text crossfade, optional progress bar, and action button.",
      slots: [],
      props: z.object({
        status: StatusEnum,
        title: z.string().min(1),
        detail: z.string().optional(),
        phase: z.string().optional(),
        startedAt: z.number().optional(),
        progress: z.number().min(0).max(100).optional(),
        actionLabel: z.string().optional(),
      }),
    },
    StatusCard: {
      description:
        "Rich animated live status card with pulsing/spinning/spring-checked indicator, ticking timer, phase transition, progress bar, metadata pills, and nested children.",
      slots: ["default"],
      props: z.object({
        status: StatusEnum,
        title: z.string().min(1),
        subtitle: z.string().optional(),
        detail: z.string().optional(),
        phase: z.string().optional(),
        startedAt: z.number().optional(),
        progress: z.number().min(0).max(100).optional(),
        progressLabel: z.string().optional(),
        meta: z
          .array(
            z.object({
              label: z.string().min(1),
              value: z.string(),
            }),
          )
          .optional(),
        actionLabel: z.string().optional(),
      }),
    },
    StepPipeline: {
      description:
        "Animated multi-step workflow tracker with active spinner/glow, spring checkmarks, durations, and expandable step details.",
      slots: [],
      props: z.object({
        title: z.string().optional(),
        orientation: z.enum(["vertical", "horizontal"]).optional(),
        compact: z.boolean().optional(),
        steps: z
          .array(
            z.object({
              id: z.string().optional(),
              label: z.string().min(1),
              status: StepStatusEnum,
              detail: z.string().optional(),
              duration: z.string().optional(),
              timestamp: z.string().optional(),
            }),
          )
          .min(1),
      }),
    },
    Timeline: {
      description: "Chronological event log with status dots, timestamps, tags, and detail text.",
      slots: [],
      props: z.object({
        title: z.string().optional(),
        items: z
          .array(
            z.object({
              id: z.string().optional(),
              title: z.string().min(1),
              detail: z.string().optional(),
              timestamp: z.string().optional(),
              status: z.enum(["neutral", "running", "completed", "warning", "error"]).optional(),
              tag: z.string().optional(),
            }),
          )
          .min(1),
      }),
    },
    AnimatedMetric: {
      description: "Spring-animated KPI card with counting number transitions, delta badge, caption, and optional inline sparkline.",
      slots: [],
      props: MetricItemSchema,
    },
    StatGrid: {
      description: "Responsive grid of AnimatedMetric KPI tiles.",
      slots: [],
      props: z.object({
        columns: z.union([z.literal(2), z.literal(3), z.literal(4)]).optional(),
        items: z.array(MetricItemSchema).min(1),
      }),
    },
    ProgressBar: {
      description: "Spring-animated linear progress bar with optional percentage and detail.",
      slots: [],
      props: z.object({
        label: z.string().optional(),
        value: z.number(),
        max: z.number().positive().optional(),
        showValue: z.boolean().optional(),
        tone: ToneEnum.optional(),
        detail: z.string().optional(),
        striped: z.boolean().optional(),
      }),
    },
    ProgressRing: {
      description: "Circular spring-animated progress ring with centered numeric readout.",
      slots: [],
      props: z.object({
        value: z.number(),
        max: z.number().positive().optional(),
        size: z.number().min(36).max(200).optional(),
        strokeWidth: z.number().min(2).max(20).optional(),
        label: z.string().optional(),
        sublabel: z.string().optional(),
        tone: ToneEnum.optional(),
      }),
    },
    Meter: {
      description: "Segmented horizontal capacity or breakdown meter bar with legend.",
      slots: [],
      props: z.object({
        label: z.string().min(1),
        value: z.number().optional(),
        max: z.number().positive().optional(),
        unit: z.string().optional(),
        detail: z.string().optional(),
        segments: z
          .array(
            z.object({
              label: z.string().min(1),
              value: z.number().min(0),
              color: z.string().optional(),
            }),
          )
          .optional(),
      }),
    },

    // ── Rich Data & Content Cards ──────────────────────────────────────────
    DataTable: {
      description: "Sortable, searchable data table with tabular numerals, badge cells, inline sparklines, and Copy CSV.",
      slots: [],
      props: z.object({
        title: z.string().optional(),
        columns: z
          .array(
            z.object({
              key: z.string().min(1),
              label: z.string().min(1),
              align: z.enum(["left", "center", "right"]).optional(),
              format: z.enum(["text", "number", "currency", "percent", "badge", "sparkline"]).optional(),
              sortable: z.boolean().optional(),
            }),
          )
          .min(1),
        rows: z.array(DataRowSchema),
        searchable: z.boolean().optional(),
        copyCsv: z.boolean().optional(),
        maxRows: z.number().int().positive().optional(),
        compact: z.boolean().optional(),
      }),
    },
    ComparisonCard: {
      description: "Side-by-side comparison matrix highlighting deltas and winners.",
      slots: [],
      props: z.object({
        title: z.string().optional(),
        subtitle: z.string().optional(),
        leftLabel: z.string().min(1),
        rightLabel: z.string().min(1),
        rows: z
          .array(
            z.object({
              label: z.string().min(1),
              left: z.union([z.string(), z.number()]),
              right: z.union([z.string(), z.number()]),
              winner: z.enum(["left", "right", "tie"]).optional(),
              delta: z.string().optional(),
            }),
          )
          .min(1),
      }),
    },
    KeyValueList: {
      description: "Structured key-value metadata rows with copyable values and optional links.",
      slots: [],
      props: z.object({
        title: z.string().optional(),
        layout: z.enum(["stacked", "inline", "grid"]).optional(),
        items: z
          .array(
            z.object({
              label: z.string().min(1),
              value: z.union([z.string(), z.number(), z.boolean()]),
              copyable: z.boolean().optional(),
              tone: ToneEnum.optional(),
              href: z.string().optional(),
            }),
          )
          .min(1),
      }),
    },
    Callout: {
      description: "Highlighted note, tip, warning, or error callout card.",
      slots: [],
      props: z.object({
        title: z.string().optional(),
        text: z.string().min(1),
        tone: z.enum(["info", "success", "warning", "danger", "neutral"]).optional(),
      }),
    },
    EntityCard: {
      description: "Rich profile/object summary card with avatar, status pill, tags, and metadata.",
      slots: [],
      props: z.object({
        name: z.string().min(1),
        subtitle: z.string().optional(),
        description: z.string().optional(),
        avatar: z.string().optional(),
        initials: z.string().optional(),
        status: z.string().optional(),
        statusTone: ToneEnum.optional(),
        tags: z.array(z.string()).optional(),
        meta: z.array(z.object({ label: z.string(), value: z.string() })).optional(),
        href: z.string().optional(),
      }),
    },
    LinkCard: {
      description: "Compact clickable link preview card.",
      slots: [],
      props: z.object({
        title: z.string().min(1),
        url: z.string().min(1),
        description: z.string().optional(),
        domain: z.string().optional(),
        badge: z.string().optional(),
      }),
    },
    AvatarGroup: {
      description: "Overlapping row of user/entity avatars with overflow counter.",
      slots: [],
      props: z.object({
        items: z
          .array(
            z.object({
              name: z.string().min(1),
              src: z.string().optional(),
              initials: z.string().optional(),
              status: z.enum(["online", "busy", "offline"]).optional(),
            }),
          )
          .min(1),
        max: z.number().int().min(1).max(12).optional(),
        size: z.enum(["sm", "md", "lg"]).optional(),
      }),
    },
    TagList: {
      description: "Wrapping row of semantic pill tags.",
      slots: [],
      props: z.object({
        items: z
          .array(
            z.union([
              z.string(),
              z.object({
                label: z.string().min(1),
                tone: ToneEnum.optional(),
              }),
            ]),
          )
          .min(1),
      }),
    },
    Badge: {
      description: "Compact inline status or category badge.",
      slots: [],
      props: z.object({
        label: z.string().min(1),
        tone: ToneEnum.optional(),
        dot: z.boolean().optional(),
        pulse: z.boolean().optional(),
      }),
    },
    CodeSnippet: {
      description: "Monospace code block with optional title and copy button.",
      slots: [],
      props: z.object({
        code: z.string(),
        language: z.string().optional(),
        title: z.string().optional(),
        copyable: z.boolean().optional(),
        maxHeight: z.number().int().positive().optional(),
      }),
    },
    DiffView: {
      description: "Line-by-line unified diff viewer comparing before and after text.",
      slots: [],
      props: z.object({
        title: z.string().optional(),
        filename: z.string().optional(),
        before: z.string(),
        after: z.string(),
      }),
    },
    Text: {
      description: "Typography block respecting Tock's scale and semantic tones.",
      slots: [],
      props: z.object({
        text: z.string(),
        variant: z.enum(["body", "muted", "caption", "heading", "title", "mono"]).optional(),
        tone: z.enum(["default", "secondary", "muted", "accent", "success", "warning", "danger"]).optional(),
        weight: z.enum(["normal", "medium", "semibold"]).optional(),
      }),
    },
    MarkdownText: {
      description: "Lightweight formatted markdown copy (bold, italic, inline code, links, lists).",
      slots: [],
      props: z.object({
        content: z.string(),
      }),
    },

    // ── Interactive Dynamic Controls ───────────────────────────────────────
    SegmentedControl: {
      description: "Animated pill segmented selector supporting two-way $bindState.",
      slots: [],
      props: z.object({
        label: z.string().optional(),
        value: z.string().optional(),
        options: z
          .array(
            z.object({
              label: z.string().min(1),
              value: z.string().min(1),
              badge: z.string().optional(),
            }),
          )
          .min(1),
        size: z.enum(["sm", "md"]).optional(),
      }),
    },
    Select: {
      description: "Dropdown select input supporting two-way $bindState.",
      slots: [],
      props: z.object({
        label: z.string().optional(),
        value: z.string().optional(),
        placeholder: z.string().optional(),
        options: z
          .array(
            z.object({
              label: z.string().min(1),
              value: z.string(),
              description: z.string().optional(),
            }),
          )
          .min(1),
      }),
    },
    Slider: {
      description: "Numeric range slider with live tabular readout and $bindState support.",
      slots: [],
      props: z.object({
        label: z.string().optional(),
        value: z.number().optional(),
        min: z.number(),
        max: z.number(),
        step: z.number().positive().optional(),
        unit: z.string().optional(),
        showValue: z.boolean().optional(),
      }),
    },
    Switch: {
      description: "Toggle switch supporting two-way $bindState.",
      slots: [],
      props: z.object({
        label: z.string().min(1),
        description: z.string().optional(),
        checked: z.boolean().optional(),
      }),
    },
    Checklist: {
      description: "Interactive checkable task list with progress bar and spring checkmarks.",
      slots: [],
      props: z.object({
        title: z.string().optional(),
        showProgress: z.boolean().optional(),
        items: z
          .array(
            z.object({
              id: z.string().min(1),
              label: z.string().min(1),
              detail: z.string().optional(),
              checked: z.boolean().optional(),
              tag: z.string().optional(),
            }),
          )
          .min(1),
      }),
    },
    TextInput: {
      description: "Single or multi-line text input supporting two-way $bindState.",
      slots: [],
      props: z.object({
        label: z.string().optional(),
        value: z.string().optional(),
        placeholder: z.string().optional(),
        multiline: z.boolean().optional(),
        inputType: z.enum(["text", "number", "email", "url"]).optional(),
      }),
    },
    ActionBar: {
      description: "Horizontal row of action buttons.",
      slots: ["default"],
      props: z.object({
        align: z.enum(["start", "end", "between"]).optional(),
      }),
    },
    Button: {
      description: "Interactive button triggering bound `on.press` actions (send_message, open_artifact, open_file, set_state, copy).",
      slots: [],
      props: z.object({
        label: z.string().min(1),
        variant: z.enum(["primary", "secondary", "ghost", "danger"]).optional(),
        size: z.enum(["sm", "md"]).optional(),
        disabled: z.boolean().optional(),
        loading: z.boolean().optional(),
      }),
    },

    // ── Bklit-Inspired D3 + Motion Charts (Cartesian) ──────────────────────
    LineChart: {
      description: "Interactive multi-series D3 line chart with hover crosshair, frosted tooltip, and smooth data morphs.",
      slots: [],
      props: z.object({
        title: z.string().optional(),
        subtitle: z.string().optional(),
        data: z.array(DataRowSchema).min(1),
        xKey: z.string().min(1),
        series: z.array(SeriesSpecSchema).min(1),
        height: z.number().min(120).max(520).optional(),
        unit: z.string().optional(),
        curve: z.enum(["monotone", "linear", "step"]).optional(),
        showGrid: z.boolean().optional(),
        showLegend: z.boolean().optional(),
        showDots: z.boolean().optional(),
        referenceLine: z.object({ value: z.number(), label: z.string().optional() }).optional(),
      }),
    },
    AreaChart: {
      description: "Interactive gradient-filled D3 area chart (regular or stacked) with hover crosshair and smooth transitions.",
      slots: [],
      props: z.object({
        title: z.string().optional(),
        subtitle: z.string().optional(),
        data: z.array(DataRowSchema).min(1),
        xKey: z.string().min(1),
        series: z.array(SeriesSpecSchema).min(1),
        stacked: z.boolean().optional(),
        height: z.number().min(120).max(520).optional(),
        unit: z.string().optional(),
        curve: z.enum(["monotone", "linear"]).optional(),
        showGrid: z.boolean().optional(),
        showLegend: z.boolean().optional(),
      }),
    },
    BarChart: {
      description: "Interactive D3 bar chart (vertical or horizontal, grouped or stacked) with rounded bars and hover tooltip.",
      slots: [],
      props: z.object({
        title: z.string().optional(),
        subtitle: z.string().optional(),
        data: z.array(DataRowSchema).min(1),
        xKey: z.string().min(1),
        series: z.array(SeriesSpecSchema).min(1),
        orientation: z.enum(["vertical", "horizontal"]).optional(),
        stacked: z.boolean().optional(),
        height: z.number().min(120).max(560).optional(),
        unit: z.string().optional(),
        showGrid: z.boolean().optional(),
        showLegend: z.boolean().optional(),
        showValues: z.boolean().optional(),
      }),
    },
    ComposedChart: {
      description: "Combined D3 bar + line overlay chart sharing an x-axis.",
      slots: [],
      props: z.object({
        title: z.string().optional(),
        subtitle: z.string().optional(),
        data: z.array(DataRowSchema).min(1),
        xKey: z.string().min(1),
        bars: z.array(SeriesSpecSchema).min(1),
        lines: z.array(SeriesSpecSchema).min(1),
        height: z.number().min(140).max(520).optional(),
        unit: z.string().optional(),
        showGrid: z.boolean().optional(),
        showLegend: z.boolean().optional(),
      }),
    },
    ScatterChart: {
      description: "Interactive D3 scatter/bubble plot with group coloring and hover details.",
      slots: [],
      props: z.object({
        title: z.string().optional(),
        subtitle: z.string().optional(),
        data: z
          .array(
            z.object({
              x: z.number(),
              y: z.number(),
              r: z.number().positive().optional(),
              label: z.string().optional(),
              group: z.string().optional(),
            }),
          )
          .min(1),
        xLabel: z.string().optional(),
        yLabel: z.string().optional(),
        height: z.number().min(140).max(520).optional(),
        showGrid: z.boolean().optional(),
        showLegend: z.boolean().optional(),
      }),
    },
    CandlestickChart: {
      description: "Interactive OHLC financial candlestick chart with optional volume bars and crosshair.",
      slots: [],
      props: z.object({
        title: z.string().optional(),
        subtitle: z.string().optional(),
        data: z
          .array(
            z.object({
              date: z.string().min(1),
              open: z.number(),
              high: z.number(),
              low: z.number(),
              close: z.number(),
              volume: z.number().optional(),
            }),
          )
          .min(1),
        height: z.number().min(160).max(520).optional(),
        unit: z.string().optional(),
        showVolume: z.boolean().optional(),
      }),
    },
    LiveLineChart: {
      description: "Real-time animated single-series line chart with pulsing terminal dot and smooth point updates.",
      slots: [],
      props: z.object({
        title: z.string().optional(),
        subtitle: z.string().optional(),
        data: z
          .array(
            z.object({
              label: z.string(),
              value: z.number(),
            }),
          )
          .min(1),
        color: z.string().optional(),
        height: z.number().min(120).max(460).optional(),
        unit: z.string().optional(),
        showPulse: z.boolean().optional(),
        target: z.number().optional(),
      }),
    },

    // ── Bklit-Inspired D3 + Motion Charts (Radial & Part-to-Whole) ─────────
    PieChart: {
      description: "Interactive D3 pie chart with slice hover lift, tooltip, and legend.",
      slots: [],
      props: z.object({
        title: z.string().optional(),
        subtitle: z.string().optional(),
        data: z
          .array(
            z.object({
              label: z.string().min(1),
              value: z.number().min(0),
              color: z.string().optional(),
            }),
          )
          .min(1),
        height: z.number().min(140).max(460).optional(),
        unit: z.string().optional(),
        showLegend: z.boolean().optional(),
        showLabels: z.boolean().optional(),
      }),
    },
    DonutChart: {
      description: "Interactive D3 donut chart with animated center readout and hover highlight.",
      slots: [],
      props: z.object({
        title: z.string().optional(),
        subtitle: z.string().optional(),
        data: z
          .array(
            z.object({
              label: z.string().min(1),
              value: z.number().min(0),
              color: z.string().optional(),
            }),
          )
          .min(1),
        centerLabel: z.string().optional(),
        centerValue: z.string().optional(),
        height: z.number().min(140).max(460).optional(),
        unit: z.string().optional(),
        showLegend: z.boolean().optional(),
      }),
    },
    RadarChart: {
      description: "Multi-axis D3 radar/spider polygon chart for multi-dimensional comparisons.",
      slots: [],
      props: z.object({
        title: z.string().optional(),
        subtitle: z.string().optional(),
        axes: z.array(z.string().min(1)).min(3),
        series: z
          .array(
            z.object({
              name: z.string().min(1),
              values: z.array(z.number()).min(3),
              color: z.string().optional(),
            }),
          )
          .min(1),
        maxValue: z.number().positive().optional(),
        height: z.number().min(160).max(460).optional(),
        showLegend: z.boolean().optional(),
      }),
    },
    RadialChart: {
      description: "Concentric polar bar chart comparing category progress around a circle.",
      slots: [],
      props: z.object({
        title: z.string().optional(),
        subtitle: z.string().optional(),
        data: z
          .array(
            z.object({
              label: z.string().min(1),
              value: z.number().min(0),
              max: z.number().positive().optional(),
              color: z.string().optional(),
            }),
          )
          .min(1),
        height: z.number().min(140).max(460).optional(),
        unit: z.string().optional(),
        showLegend: z.boolean().optional(),
      }),
    },
    RingChart: {
      description: "Apple-activity-style concentric progress rings with centered summary.",
      slots: [],
      props: z.object({
        title: z.string().optional(),
        subtitle: z.string().optional(),
        data: z
          .array(
            z.object({
              label: z.string().min(1),
              value: z.number().min(0),
              max: z.number().positive().optional(),
              color: z.string().optional(),
            }),
          )
          .min(1),
        centerLabel: z.string().optional(),
        centerValue: z.string().optional(),
        height: z.number().min(140).max(420).optional(),
      }),
    },
    Gauge: {
      description: "Semi-circular KPI gauge arc with animated needle/fill and threshold tones.",
      slots: [],
      props: z.object({
        title: z.string().optional(),
        value: z.number(),
        min: z.number().optional(),
        max: z.number().optional(),
        unit: z.string().optional(),
        label: z.string().optional(),
        thresholds: z
          .array(
            z.object({
              value: z.number(),
              tone: z.enum(["good", "warn", "bad"]).optional(),
            }),
          )
          .optional(),
        height: z.number().min(120).max(320).optional(),
      }),
    },
    SunburstChart: {
      description: "Hierarchical D3 radial partition sunburst with interactive hover breadcrumbs.",
      slots: [],
      props: z.object({
        title: z.string().optional(),
        subtitle: z.string().optional(),
        data: z.object({
          name: z.string().min(1),
          value: z.number().optional(),
          color: z.string().optional(),
          children: z.array(z.unknown()).optional(),
        }),
        height: z.number().min(180).max(480).optional(),
        unit: z.string().optional(),
      }),
    },

    // ── Bklit-Inspired D3 + Motion Charts (Flow, Hierarchy & Time) ─────────
    FunnelChart: {
      description: "Conversion funnel stages with proportional bars and step-to-step conversion rates.",
      slots: [],
      props: z.object({
        title: z.string().optional(),
        subtitle: z.string().optional(),
        data: z
          .array(
            z.object({
              label: z.string().min(1),
              value: z.number().min(0),
              color: z.string().optional(),
            }),
          )
          .min(1),
        height: z.number().min(140).max(480).optional(),
        unit: z.string().optional(),
        showConversion: z.boolean().optional(),
      }),
    },
    HeatmapChart: {
      description: "2D matrix heatmap with sequential color scale and hover cell inspection.",
      slots: [],
      props: z.object({
        title: z.string().optional(),
        subtitle: z.string().optional(),
        xLabels: z.array(z.string().min(1)).min(1),
        yLabels: z.array(z.string().min(1)).min(1),
        cells: z.array(
          z.object({
            x: z.union([z.number(), z.string()]),
            y: z.union([z.number(), z.string()]),
            value: z.number(),
          }),
        ),
        height: z.number().min(140).max(480).optional(),
        unit: z.string().optional(),
        showValues: z.boolean().optional(),
      }),
    },
    SankeyChart: {
      description: "Interactive D3 Sankey flow diagram visualizing weighted links between nodes.",
      slots: [],
      props: z.object({
        title: z.string().optional(),
        subtitle: z.string().optional(),
        nodes: z
          .array(
            z.object({
              id: z.string().min(1),
              label: z.string().min(1),
              color: z.string().optional(),
            }),
          )
          .min(2),
        links: z
          .array(
            z.object({
              source: z.string().min(1),
              target: z.string().min(1),
              value: z.number().positive(),
            }),
          )
          .min(1),
        height: z.number().min(160).max(520).optional(),
        unit: z.string().optional(),
      }),
    },
    GanttChart: {
      description: "Interactive horizontal schedule/roadmap timeline with progress fills and status tones.",
      slots: [],
      props: z.object({
        title: z.string().optional(),
        subtitle: z.string().optional(),
        tasks: z
          .array(
            z.object({
              id: z.string().optional(),
              label: z.string().min(1),
              start: z.union([z.number(), z.string()]),
              end: z.union([z.number(), z.string()]),
              progress: z.number().min(0).max(100).optional(),
              group: z.string().optional(),
              color: z.string().optional(),
              status: z.enum(["pending", "running", "completed", "delayed"]).optional(),
            }),
          )
          .min(1),
        height: z.number().min(140).max(520).optional(),
      }),
    },
    Sparkline: {
      description: "Compact inline trend sparkline with optional area gradient and terminal dot.",
      slots: [],
      props: z.object({
        data: z.array(z.number()).min(2),
        color: z.string().optional(),
        height: z.number().min(16).max(96).optional(),
        width: z.number().min(40).max(320).optional(),
        showArea: z.boolean().optional(),
        showEndDot: z.boolean().optional(),
      }),
    },
  },
  actions: {
    send_message: {
      description: "Send a follow-up user message to the current chat thread.",
      params: z.object({
        text: z.string().min(1),
      }),
    },
    open_artifact: {
      description: "Open a Tock Artifact in the workspace right sidebar.",
      params: z.object({
        artifactId: z.string().min(1),
        title: z.string().optional(),
      }),
    },
    open_file: {
      description: "Open a workspace or stored file in the workspace right sidebar.",
      params: z.object({
        path: z.string().optional(),
        fileId: z.string().optional(),
        title: z.string().optional(),
      }),
    },
    set_state: {
      description: "Update a value in the visual card's reactive state at a JSON Pointer path.",
      params: z.object({
        path: z.string().min(1),
        value: z.unknown(),
      }),
    },
    copy: {
      description: "Copy text to the user's clipboard.",
      params: z.object({
        text: z.string().min(1),
        label: z.string().optional(),
      }),
    },
  },
})

export type VisualCatalog = typeof visualCatalog
export type VisualComponentName = keyof typeof visualCatalog.data.components
export type VisualActionName = keyof typeof visualCatalog.data.actions

export const VISUAL_COMPONENT_NAMES = Object.keys(
  visualCatalog.data.components,
) as readonly VisualComponentName[]

export const VISUAL_ACTION_NAMES = Object.keys(
  visualCatalog.data.actions,
) as readonly VisualActionName[]
