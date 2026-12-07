import type { ComponentRegistry, ComponentRenderProps } from "@json-render/react"
import {
  LazyAreaChart,
  LazyBarChart,
  LazyCandlestickChart,
  LazyComposedChart,
  LazyDonutChart,
  LazyFunnelChart,
  LazyGanttChart,
  LazyGauge,
  LazyHeatmapChart,
  LazyLineChart,
  LazyLiveLineChart,
  LazyPieChart,
  LazyRadarChart,
  LazyRadialChart,
  LazyRingChart,
  LazySankeyChart,
  LazyScatterChart,
  LazySparkline,
  LazySunburstChart,
} from "./charts/lazy"
import {
  VisualActionBar,
  VisualButton,
  VisualChecklist,
  VisualSegmentedControl,
  VisualSelect,
  VisualSlider,
  VisualSwitch,
  VisualTextInput,
} from "./components/controls"
import {
  VisualAvatarGroup,
  VisualBadge,
  VisualCallout,
  VisualCodeSnippet,
  VisualComparisonCard,
  VisualDataTable,
  VisualDiffView,
  VisualEntityCard,
  VisualKeyValueList,
  VisualLinkCard,
  VisualMarkdownText,
  VisualTagList,
  VisualText,
} from "./components/data"
import {
  VisualAccordion,
  VisualCard,
  VisualDivider,
  VisualGrid,
  VisualSectionHeader,
  VisualSplit,
  VisualStack,
  VisualTabPanel,
  VisualTabs,
} from "./components/layout"
import {
  VisualAnimatedMetric,
  VisualMeter,
  VisualProgressBar,
  VisualProgressRing,
  VisualStatGrid,
  VisualStatusBanner,
  VisualStatusCard,
  VisualStepPipeline,
  VisualTimeline,
} from "./components/status"

type AnyProps = ComponentRenderProps<any>

export const visualRegistry: ComponentRegistry = {
  // ── Layout & Composition ───────────────────────────────────────────────
  Card: ({ element, children }: AnyProps) => <VisualCard {...element.props}>{children}</VisualCard>,
  Stack: ({ element, children }: AnyProps) => <VisualStack {...element.props}>{children}</VisualStack>,
  Grid: ({ element, children }: AnyProps) => <VisualGrid {...element.props}>{children}</VisualGrid>,
  Tabs: ({ element, bindings, children }: AnyProps) => (
    <VisualTabs {...element.props} bindingPath={bindings?.value}>
      {children}
    </VisualTabs>
  ),
  TabPanel: ({ element, children }: AnyProps) => <VisualTabPanel {...element.props}>{children}</VisualTabPanel>,
  Accordion: ({ element, children }: AnyProps) => <VisualAccordion {...element.props}>{children}</VisualAccordion>,
  Split: ({ element, children }: AnyProps) => <VisualSplit {...element.props}>{children}</VisualSplit>,
  SectionHeader: ({ element }: AnyProps) => <VisualSectionHeader {...element.props} />,
  Divider: ({ element }: AnyProps) => <VisualDivider {...element.props} />,

  // ── Live Status & Motion Primitives ────────────────────────────────────
  StatusBanner: ({ element, emit }: AnyProps) => (
    <VisualStatusBanner {...element.props} onAction={() => emit("press")} />
  ),
  StatusCard: ({ element, emit, children }: AnyProps) => (
    <VisualStatusCard {...element.props} onAction={() => emit("press")}>
      {children}
    </VisualStatusCard>
  ),
  StepPipeline: ({ element }: AnyProps) => <VisualStepPipeline {...element.props} />,
  Timeline: ({ element }: AnyProps) => <VisualTimeline {...element.props} />,
  AnimatedMetric: ({ element }: AnyProps) => <VisualAnimatedMetric {...element.props} />,
  StatGrid: ({ element }: AnyProps) => <VisualStatGrid {...element.props} />,
  ProgressBar: ({ element }: AnyProps) => <VisualProgressBar {...element.props} />,
  ProgressRing: ({ element }: AnyProps) => <VisualProgressRing {...element.props} />,
  Meter: ({ element }: AnyProps) => <VisualMeter {...element.props} />,

  // ── Rich Data & Content Cards ──────────────────────────────────────────
  DataTable: ({ element }: AnyProps) => <VisualDataTable {...element.props} />,
  ComparisonCard: ({ element }: AnyProps) => <VisualComparisonCard {...element.props} />,
  KeyValueList: ({ element }: AnyProps) => <VisualKeyValueList {...element.props} />,
  Callout: ({ element }: AnyProps) => <VisualCallout {...element.props} />,
  EntityCard: ({ element }: AnyProps) => <VisualEntityCard {...element.props} />,
  LinkCard: ({ element }: AnyProps) => <VisualLinkCard {...element.props} />,
  AvatarGroup: ({ element }: AnyProps) => <VisualAvatarGroup {...element.props} />,
  TagList: ({ element }: AnyProps) => <VisualTagList {...element.props} />,
  Badge: ({ element }: AnyProps) => <VisualBadge {...element.props} />,
  CodeSnippet: ({ element }: AnyProps) => <VisualCodeSnippet {...element.props} />,
  DiffView: ({ element }: AnyProps) => <VisualDiffView {...element.props} />,
  Text: ({ element }: AnyProps) => <VisualText {...element.props} />,
  MarkdownText: ({ element }: AnyProps) => <VisualMarkdownText {...element.props} />,

  // ── Interactive Dynamic Controls ───────────────────────────────────────
  SegmentedControl: ({ element, bindings, emit }: AnyProps) => (
    <VisualSegmentedControl {...element.props} bindingPath={bindings?.value} onChange={() => emit("change")} />
  ),
  Select: ({ element, bindings, emit }: AnyProps) => (
    <VisualSelect {...element.props} bindingPath={bindings?.value} onChange={() => emit("change")} />
  ),
  Slider: ({ element, bindings, emit }: AnyProps) => (
    <VisualSlider {...element.props} bindingPath={bindings?.value} onChange={() => emit("change")} />
  ),
  Switch: ({ element, bindings, emit }: AnyProps) => (
    <VisualSwitch {...element.props} bindingPath={bindings?.checked} onChange={() => emit("change")} />
  ),
  Checklist: ({ element, bindings, emit }: AnyProps) => (
    <VisualChecklist {...element.props} bindingPath={bindings?.items} onChange={() => emit("change")} />
  ),
  TextInput: ({ element, bindings, emit }: AnyProps) => (
    <VisualTextInput {...element.props} bindingPath={bindings?.value} onChange={() => emit("change")} />
  ),
  ActionBar: ({ element, children }: AnyProps) => <VisualActionBar {...element.props}>{children}</VisualActionBar>,
  Button: ({ element, emit }: AnyProps) => <VisualButton {...element.props} onPress={() => emit("press")} />,

  // ── Bklit-Inspired Lazy D3 + Motion Charts ─────────────────────────────
  LineChart: ({ element }: AnyProps) => <LazyLineChart {...element.props} />,
  AreaChart: ({ element }: AnyProps) => <LazyAreaChart {...element.props} />,
  BarChart: ({ element }: AnyProps) => <LazyBarChart {...element.props} />,
  ComposedChart: ({ element }: AnyProps) => <LazyComposedChart {...element.props} />,
  ScatterChart: ({ element }: AnyProps) => <LazyScatterChart {...element.props} />,
  CandlestickChart: ({ element }: AnyProps) => <LazyCandlestickChart {...element.props} />,
  LiveLineChart: ({ element }: AnyProps) => <LazyLiveLineChart {...element.props} />,
  PieChart: ({ element }: AnyProps) => <LazyPieChart {...element.props} />,
  DonutChart: ({ element }: AnyProps) => <LazyDonutChart {...element.props} />,
  RadarChart: ({ element }: AnyProps) => <LazyRadarChart {...element.props} />,
  RadialChart: ({ element }: AnyProps) => <LazyRadialChart {...element.props} />,
  RingChart: ({ element }: AnyProps) => <LazyRingChart {...element.props} />,
  Gauge: ({ element }: AnyProps) => <LazyGauge {...element.props} />,
  SunburstChart: ({ element }: AnyProps) => <LazySunburstChart {...element.props} />,
  FunnelChart: ({ element }: AnyProps) => <LazyFunnelChart {...element.props} />,
  HeatmapChart: ({ element }: AnyProps) => <LazyHeatmapChart {...element.props} />,
  SankeyChart: ({ element }: AnyProps) => <LazySankeyChart {...element.props} />,
  GanttChart: ({ element }: AnyProps) => <LazyGanttChart {...element.props} />,
  Sparkline: ({ element }: AnyProps) => <LazySparkline {...element.props} />,
}
