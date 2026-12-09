import { Suspense, type ComponentType } from "react"
import { ErrorBoundary } from "~/components/ui/error-boundary"
import { lazyWithRetry } from "~/lib/lazyWithRetry"
import type {
  AreaChartProps,
  BarChartProps,
  CandlestickChartProps,
  ComposedChartProps,
  LineChartProps,
  LiveLineChartProps,
  ScatterChartProps,
} from "./cartesian"
import type {
  FunnelChartProps,
  GanttChartProps,
  HeatmapChartProps,
  SankeyChartProps,
  SparklineProps,
} from "./flow"
import type {
  DonutChartProps,
  GaugeProps,
  PieChartProps,
  RadarChartProps,
  RadialChartProps,
  RingChartProps,
  SunburstChartProps,
} from "./radial"

const ChartSkeleton = ({ height = 180 }: { readonly height?: number }) => (
  <div
    style={{ height }}
    className="w-full animate-skeleton rounded-xl border border-hairline bg-surface-1/50"
    aria-busy="true"
  />
)

function lazyWrap<P extends { readonly height?: number }>(
  loader: () => Promise<{ default: ComponentType<P> }>,
) {
  const LazyComp = lazyWithRetry(loader)
  return function WrappedLazyChart(props: P) {
    return (
      <ErrorBoundary variant="inline" label="chart">
        <Suspense fallback={<ChartSkeleton height={props.height ?? 190} />}>
          <LazyComp {...props} />
        </Suspense>
      </ErrorBoundary>
    )
  }
}

// Cartesian family (code-split chunk)
export const LazyLineChart = lazyWrap<LineChartProps>(() =>
  import("./cartesian").then((m) => ({ default: m.LineChart })),
)
export const LazyAreaChart = lazyWrap<AreaChartProps>(() =>
  import("./cartesian").then((m) => ({ default: m.AreaChart })),
)
export const LazyBarChart = lazyWrap<BarChartProps>(() =>
  import("./cartesian").then((m) => ({ default: m.BarChart })),
)
export const LazyComposedChart = lazyWrap<ComposedChartProps>(() =>
  import("./cartesian").then((m) => ({ default: m.ComposedChart })),
)
export const LazyScatterChart = lazyWrap<ScatterChartProps>(() =>
  import("./cartesian").then((m) => ({ default: m.ScatterChart })),
)
export const LazyCandlestickChart = lazyWrap<CandlestickChartProps>(() =>
  import("./cartesian").then((m) => ({ default: m.CandlestickChart })),
)
export const LazyLiveLineChart = lazyWrap<LiveLineChartProps>(() =>
  import("./cartesian").then((m) => ({ default: m.LiveLineChart })),
)

// Radial & Part-to-Whole family (code-split chunk)
export const LazyPieChart = lazyWrap<PieChartProps>(() =>
  import("./radial").then((m) => ({ default: m.PieChart })),
)
export const LazyDonutChart = lazyWrap<DonutChartProps>(() =>
  import("./radial").then((m) => ({ default: m.DonutChart })),
)
export const LazyRadarChart = lazyWrap<RadarChartProps>(() =>
  import("./radial").then((m) => ({ default: m.RadarChart })),
)
export const LazyRadialChart = lazyWrap<RadialChartProps>(() =>
  import("./radial").then((m) => ({ default: m.RadialChart })),
)
export const LazyRingChart = lazyWrap<RingChartProps>(() =>
  import("./radial").then((m) => ({ default: m.RingChart })),
)
export const LazyGauge = lazyWrap<GaugeProps>(() =>
  import("./radial").then((m) => ({ default: m.Gauge })),
)
export const LazySunburstChart = lazyWrap<SunburstChartProps>(() =>
  import("./radial").then((m) => ({ default: m.SunburstChart })),
)

// Flow, Hierarchy & Time family (code-split chunk)
export const LazyFunnelChart = lazyWrap<FunnelChartProps>(() =>
  import("./flow").then((m) => ({ default: m.FunnelChart })),
)
export const LazyHeatmapChart = lazyWrap<HeatmapChartProps>(() =>
  import("./flow").then((m) => ({ default: m.HeatmapChart })),
)
export const LazySankeyChart = lazyWrap<SankeyChartProps>(() =>
  import("./flow").then((m) => ({ default: m.SankeyChart })),
)
export const LazyGanttChart = lazyWrap<GanttChartProps>(() =>
  import("./flow").then((m) => ({ default: m.GanttChart })),
)
export const LazySparkline = lazyWrap<SparklineProps>(() =>
  import("./flow").then((m) => ({ default: m.Sparkline })),
)
