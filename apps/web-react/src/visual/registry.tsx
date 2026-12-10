import {
  KIKO_COMPONENT_DESCRIPTIONS,
  KIKO_COMPONENT_SCHEMAS,
  KIKO_OPENUI_ACTIONS,
  KIKO_OPENUI_COMPONENT_GROUPS,
  KIKO_OPENUI_FUNCTIONS,
  type VisualComponentName,
} from "@kiko/protocol/visual"
import {
  createLibrary,
  defineComponent,
  useFormName,
  useSetFieldValue,
  useStateField,
  useTriggerAction,
  type ComponentRenderProps,
} from "@openuidev/react-lang"
import { Fragment, type ReactNode } from "react"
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
  normalizeVisualTone,
  VisualAccordion,
  VisualCard,
  VisualDivider,
  VisualGrid,
  VisualSectionHeader,
  VisualSplit,
  VisualStack,
  VisualTabPanel,
  VisualTabs,
  type VisualTone,
} from "./components/layout"
import {
  VisualCardHeader,
  VisualCarousel,
  VisualCheckBoxGroup,
  VisualDatePicker,
  VisualFollowUpBlock,
  VisualForm,
  VisualFormControl,
  VisualImageCard,
  VisualListBlock,
  VisualRadioGroup,
  VisualTextArea,
} from "./components/openui-extras"
import {
  normalizeLiveStatus,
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

function mapTone(tone: unknown): VisualTone | undefined {
  return normalizeVisualTone(tone)
}

function mapDeltaTone(tone: unknown): "up" | "down" | "neutral" | undefined {
  if (tone === "good" || tone === "up") return "up"
  if (tone === "bad" || tone === "down") return "down"
  if (tone === "neutral") return "neutral"
  return undefined
}

function renderChildren(
  items: unknown,
  renderNode: (value: unknown) => ReactNode,
): ReactNode {
  if (!Array.isArray(items)) return items !== undefined ? renderNode(items) : null
  return items.map((child, idx) => <Fragment key={idx}>{renderNode(child)}</Fragment>)
}

type RenderFn = (arg: ComponentRenderProps<any>) => ReactNode

function makeComponent(name: VisualComponentName, component: RenderFn) {
  return defineComponent({
    name,
    props: KIKO_COMPONENT_SCHEMAS[name],
    description: KIKO_COMPONENT_DESCRIPTIONS[name],
    component,
  })
}

const components = [
  // ── 1. Layout & Structure ──────────────────────────────────────────────────
  makeComponent("Card", ({ props, renderNode }) => (
    <VisualCard
      title={props.title}
      subtitle={props.subtitle}
      badge={props.badge}
      badgeTone={mapTone(props.tone ?? props.badgeTone)}
      footer={props.footer}
      padding={props.padding}
      interactive={props.interactive}
    >
      {renderChildren(props.children, renderNode)}
    </VisualCard>
  )),
  makeComponent("CardHeader", ({ props }) => <VisualCardHeader {...props} />),
  makeComponent("Stack", ({ props, renderNode }) => (
    <VisualStack
      direction={props.direction}
      gap={props.gap}
      align={props.align}
      justify={props.justify}
      wrap={props.wrap}
    >
      {renderChildren(props.children, renderNode)}
    </VisualStack>
  )),
  makeComponent("Grid", ({ props, renderNode }) => (
    <VisualGrid columns={props.columns} gap={props.gap}>
      {renderChildren(props.children, renderNode)}
    </VisualGrid>
  )),
  makeComponent("Tabs", ({ props, renderNode }) => {
    const field = useStateField<string>("activeTab", props.activeTab)
    return (
      <VisualTabs
        tabs={Array.isArray(props.tabs) ? props.tabs : []}
        defaultTab={props.defaultTab}
        value={typeof field.value === "string" ? field.value : undefined}
        onValueChange={(next) => field.setValue(next)}
      >
        {renderChildren(props.children, renderNode)}
      </VisualTabs>
    )
  }),
  makeComponent("TabPanel", ({ props, renderNode }) => (
    <VisualTabPanel tabId={props.tabId}>{renderChildren(props.children, renderNode)}</VisualTabPanel>
  )),
  makeComponent("Accordion", ({ props, renderNode }) => (
    <VisualAccordion title={props.title} subtitle={props.subtitle} defaultOpen={props.defaultOpen}>
      {renderChildren(props.children, renderNode)}
    </VisualAccordion>
  )),
  makeComponent("Split", ({ props, renderNode }) => (
    <VisualSplit
      ratio={
        props.ratio === "1:2"
          ? "40/60"
          : props.ratio === "2:1"
            ? "60/40"
            : props.ratio === "1:3"
              ? "30/70"
              : props.ratio === "3:1"
                ? "70/30"
                : props.ratio === "1:1"
                  ? "50/50"
                  : props.ratio
                  ? undefined
                  : undefined
      }
      gap={props.gap}
    >
      {renderChildren(props.children, renderNode)}
    </VisualSplit>
  )),
  makeComponent("Carousel", ({ props, renderNode }) => (
    <VisualCarousel title={props.title} itemWidth={props.itemWidth}>
      {renderChildren(props.children, renderNode)}
    </VisualCarousel>
  )),
  makeComponent("SectionHeader", ({ props }) => (
    <VisualSectionHeader
      title={props.title}
      subtitle={props.subtitle}
      badge={props.badge}
      badgeTone={mapTone((props as { tone?: unknown }).tone)}
      eyebrow={(props as { eyebrow?: string }).eyebrow}
    />
  )),
  makeComponent("Divider", ({ props }) => <VisualDivider {...props} />),
  makeComponent("ListBlock", ({ props }) => <VisualListBlock {...props} />),

  // ── 2. Live Status & Motion ────────────────────────────────────────────────
  makeComponent("StatusBanner", ({ props }) => (
    <VisualStatusBanner
      status={normalizeLiveStatus(props.status)}
      title={props.title}
      detail={props.detail}
      progress={props.progress}
      updatedAt={props.updatedAt}
      startedAt={(props as { startedAt?: number }).startedAt}
      phase={(props as { phase?: string }).phase}
      actionLabel={(props as { actionLabel?: string }).actionLabel}
    />
  )),
  makeComponent("StatusCard", ({ props, renderNode }) => (
    <VisualStatusCard
      status={normalizeLiveStatus(props.status)}
      title={props.title}
      subtitle={props.subtitle}
      progress={props.progress}
      detail={(props as { detail?: string }).detail}
      phase={(props as { phase?: string }).phase}
      progressLabel={(props as { progressLabel?: string }).progressLabel}
      meta={
        typeof props.meta === "string"
          ? props.meta
          : Array.isArray(props.meta)
            ? (props.meta as readonly { label: string; value: string }[])
            : props.meta
      }
    >
      {renderChildren(props.children, renderNode)}
    </VisualStatusCard>
  )),
  makeComponent("StepPipeline", ({ props }) => <VisualStepPipeline {...props} />),
  makeComponent("Timeline", ({ props }) => (
    <VisualTimeline
      title={(props as { title?: string }).title}
      items={(Array.isArray(props.items) ? props.items : []).map((item: any) => ({
        title: item.title,
        detail: item.detail,
        timestamp: item.time,
        time: item.time,
        tone: item.tone,
      }))}
    />
  )),
  makeComponent("AnimatedMetric", ({ props }) => (
    <VisualAnimatedMetric
      label={props.label}
      value={props.value}
      prefix={props.prefix}
      suffix={props.suffix}
      delta={props.delta}
      deltaTone={mapDeltaTone(props.deltaTone)}
      caption={props.hint}
      hint={props.hint}
      sparkline={props.sparkline}
      decimals={(props as { decimals?: number }).decimals}
      color={(props as { color?: string }).color}
    />
  )),
  makeComponent("StatGrid", ({ props }) => (
    <VisualStatGrid
      columns={props.columns}
      items={(Array.isArray(props.items) ? props.items : []).map((item: any) => ({
        ...item,
        deltaTone: mapDeltaTone(item.deltaTone),
        caption: item.hint,
        hint: item.hint,
      }))}
    />
  )),
  makeComponent("ProgressBar", ({ props }) => (
    <VisualProgressBar
      value={props.value}
      label={props.label}
      detail={props.detail}
      tone={mapTone(props.tone)}
      indeterminate={props.indeterminate}
    />
  )),
  makeComponent("ProgressRing", ({ props }) => (
    <VisualProgressRing
      value={props.value}
      label={props.label}
      size={props.size}
      tone={mapTone(props.tone)}
    />
  )),
  makeComponent("Meter", ({ props }) => <VisualMeter {...props} />),

  // ── 3. Data & Content ──────────────────────────────────────────────────────
  makeComponent("DataTable", ({ props }) => (
    <VisualDataTable
      title={props.title}
      columns={Array.isArray(props.columns) ? props.columns : []}
      rows={Array.isArray(props.rows) ? props.rows : []}
      searchable={props.searchable}
      sortable={props.sortable}
      pageSize={props.pageSize}
      maxRows={props.pageSize}
      compact={props.compact}
    />
  )),
  makeComponent("ComparisonCard", ({ props }) => (
    <VisualComparisonCard
      title={props.title}
      subtitle={(props as { subtitle?: string }).subtitle}
      columns={Array.isArray(props.columns) ? props.columns : []}
      rows={(Array.isArray(props.rows) ? props.rows : []).map((row: any) => ({
        label: row.label,
        values: row.values,
        highlight: row.highlight,
      }))}
    />
  )),
  makeComponent("KeyValueList", ({ props }) => (
    <VisualKeyValueList
      columns={props.columns}
      layout={props.columns === "2" ? "grid" : "inline"}
      items={(Array.isArray(props.items) ? props.items : []).map((item: any) => ({
        label: item.key,
        key: item.key,
        value: item.value,
        copyable: item.copyable,
        tone: mapTone(item.tone),
      }))}
    />
  )),
  makeComponent("Callout", ({ props }) => (
    <VisualCallout title={props.title} text={props.body} body={props.body} tone={mapTone(props.tone) ?? props.tone} />
  )),
  makeComponent("EntityCard", ({ props }) => (
    <VisualEntityCard
      name={props.title}
      title={props.title}
      subtitle={props.subtitle}
      description={props.description}
      badge={props.badge}
      status={props.badge}
      tone={props.tone}
      statusTone={mapTone(props.tone)}
      meta={props.meta}
    />
  )),
  makeComponent("LinkCard", ({ props }) => (
    <VisualLinkCard
      title={props.title}
      url={props.url}
      description={props.subtitle}
      subtitle={props.subtitle}
      domain={props.domain}
      badge={(props as { badge?: string }).badge}
    />
  )),
  makeComponent("ImageCard", ({ props }) => <VisualImageCard {...props} />),
  makeComponent("AvatarGroup", ({ props }) => (
    <VisualAvatarGroup
      max={props.max}
      items={(Array.isArray(props.items) ? props.items : []).map((item: any) => ({
        name: item.name,
      }))}
    />
  )),
  makeComponent("TagList", ({ props }) => (
    <VisualTagList
      items={(Array.isArray(props.tags) ? props.tags : []).map((tag: any) =>
        typeof tag === "string"
          ? tag
          : { label: tag.label, tone: mapTone(tag.tone) },
      )}
    />
  )),
  makeComponent("Badge", ({ props }) => (
    <VisualBadge label={props.label} tone={mapTone(props.tone)} />
  )),
  makeComponent("CodeSnippet", ({ props }) => <VisualCodeSnippet {...props} />),
  makeComponent("DiffView", ({ props }) => (
    <VisualDiffView
      before={props.before}
      after={props.after}
      title={props.title}
      beforeLabel={props.beforeLabel}
      afterLabel={props.afterLabel}
    />
  )),
  makeComponent("Text", ({ props }) => (
    <VisualText text={props.text} variant={props.variant as never} tone={mapTone(props.tone) as never} />
  )),
  makeComponent("MarkdownText", ({ props }) => <VisualMarkdownText {...props} />),

  // ── 4. Forms, Interactive Controls & Chat Flow ─────────────────────────────
  makeComponent("Form", ({ props, renderNode }) => (
    <VisualForm
      name={props.name}
      title={props.title}
      description={props.description}
      submitLabel={props.submitLabel}
      action={props.action}
    >
      {renderChildren(props.children, renderNode)}
    </VisualForm>
  )),
  makeComponent("FormControl", ({ props, renderNode }) => (
    <VisualFormControl label={props.label} hint={props.hint} required={props.required}>
      {renderNode(props.child)}
    </VisualFormControl>
  )),
  makeComponent("TextInput", ({ props }) => {
    const field = useStateField<string>(props.name || props.label || "value", props.value)
    const formName = useFormName()
    const setFieldValue = useSetFieldValue()
    return (
      <VisualTextInput
        label={props.label}
        name={props.name}
        rules={props.rules}
        placeholder={props.placeholder}
        inputType={props.type}
        value={typeof field.value === "string" ? field.value : undefined}
        onValueChange={(next) => {
          field.setValue(next)
          if (formName && (props.name || props.label)) {
            setFieldValue(formName, "TextInput", props.name || props.label || "input", next, false)
          }
        }}
      />
    )
  }),
  makeComponent("TextArea", ({ props }) => {
    const field = useStateField<string>(props.name || props.label || "value", props.value)
    return (
      <VisualTextArea
        name={props.name}
        label={props.label}
        placeholder={props.placeholder}
        rules={props.rules}
        rows={props.rows}
        value={typeof field.value === "string" ? field.value : undefined}
        onValueChange={(next) => field.setValue(next)}
      />
    )
  }),
  makeComponent("Select", ({ props }) => {
    const field = useStateField<string>(props.name || props.label || "value", props.value)
    const formName = useFormName()
    const setFieldValue = useSetFieldValue()
    return (
      <VisualSelect
        label={props.label}
        name={props.name}
        rules={(props as { rules?: string }).rules}
        placeholder={props.placeholder}
        options={Array.isArray(props.options) ? props.options : []}
        value={typeof field.value === "string" ? field.value : undefined}
        onValueChange={(next) => {
          field.setValue(next)
          if (formName && (props.name || props.label)) {
            setFieldValue(formName, "Select", props.name || props.label || "select", next, false)
          }
        }}
      />
    )
  }),
  makeComponent("DatePicker", ({ props }) => {
    const field = useStateField<string>(props.name || props.label || "value", props.value)
    return (
      <VisualDatePicker
        name={props.name}
        label={props.label}
        min={props.min}
        max={props.max}
        value={typeof field.value === "string" ? field.value : undefined}
        onValueChange={(next) => field.setValue(next)}
      />
    )
  }),
  makeComponent("RadioGroup", ({ props }) => {
    const field = useStateField<string>(props.name || props.label || "value", props.value)
    return (
      <VisualRadioGroup
        name={props.name}
        label={props.label}
        options={Array.isArray(props.options) ? props.options : []}
        value={typeof field.value === "string" ? field.value : undefined}
        onValueChange={(next) => field.setValue(next)}
      />
    )
  }),
  makeComponent("CheckBoxGroup", ({ props }) => {
    const field = useStateField<string[]>(props.name || props.label || "value", props.value)
    return (
      <VisualCheckBoxGroup
        name={props.name}
        label={props.label}
        options={Array.isArray(props.options) ? props.options : []}
        value={Array.isArray(field.value) ? field.value : undefined}
        onValueChange={(next) => field.setValue(next)}
      />
    )
  }),
  makeComponent("SegmentedControl", ({ props }) => {
    const field = useStateField<string>(props.label || "value", props.value)
    return (
      <VisualSegmentedControl
        label={props.label}
        options={Array.isArray(props.options) ? props.options : []}
        value={typeof field.value === "string" ? field.value : undefined}
        onValueChange={(next) => field.setValue(next)}
      />
    )
  }),
  makeComponent("Slider", ({ props }) => {
    const field = useStateField<number>(props.label || "value", props.value)
    return (
      <VisualSlider
        label={props.label}
        min={props.min ?? 0}
        max={props.max ?? 100}
        step={props.step}
        unit={props.unit}
        value={typeof field.value === "number" ? field.value : undefined}
        onValueChange={(next) => field.setValue(next)}
      />
    )
  }),
  makeComponent("Switch", ({ props }) => {
    const field = useStateField<boolean>(props.label || "checked", props.checked)
    return (
      <VisualSwitch
        label={props.label}
        description={props.description}
        checked={typeof field.value === "boolean" ? field.value : undefined}
        onValueChange={(next) => field.setValue(next)}
      />
    )
  }),
  makeComponent("Checklist", ({ props }) => {
    const field = useStateField<string[]>(props.title || "value", props.value)
    return (
      <VisualChecklist
        title={props.title}
        items={Array.isArray(props.items) ? props.items : []}
        selectedIds={Array.isArray(field.value) ? field.value : undefined}
        onValueChange={(next) => field.setValue(next)}
      />
    )
  }),
  makeComponent("Button", ({ props }) => {
    const triggerAction = useTriggerAction()
    const formName = useFormName()
    return (
      <VisualButton
        label={props.label}
        variant={props.variant}
        size={props.size}
        disabled={props.disabled}
        onPress={() => void triggerAction(props.label, formName, props.action)}
      />
    )
  }),
  makeComponent("ActionBar", ({ props, renderNode }) => (
    <VisualActionBar align={props.align}>{renderChildren(props.children, renderNode)}</VisualActionBar>
  )),
  makeComponent("FollowUpBlock", ({ props }) => <VisualFollowUpBlock {...props} />),

  // ── 5. Charts (Lazy D3 + Motion) ───────────────────────────────────────────
  makeComponent("LineChart", ({ props }) => (
    <LazyLineChart
      title={props.title}
      subtitle={props.subtitle}
      data={Array.isArray(props.data) ? props.data : []}
      xKey={props.xKey}
      series={Array.isArray(props.series) ? props.series : []}
      height={props.height}
      unit={props.unit}
      curved={props.curved}
      curve={props.curved === false ? "linear" : "monotone"}
      showGrid={props.showGrid}
      showLegend={props.showLegend}
    />
  )),
  makeComponent("AreaChart", ({ props }) => (
    <LazyAreaChart
      title={props.title}
      subtitle={props.subtitle}
      data={Array.isArray(props.data) ? props.data : []}
      xKey={props.xKey}
      series={Array.isArray(props.series) ? props.series : []}
      stacked={props.stacked}
      height={props.height}
      unit={props.unit}
      showGrid={props.showGrid}
      showLegend={props.showLegend}
    />
  )),
  makeComponent("BarChart", ({ props }) => (
    <LazyBarChart
      title={props.title}
      subtitle={props.subtitle}
      data={Array.isArray(props.data) ? props.data : []}
      xKey={props.xKey}
      series={Array.isArray(props.series) ? props.series : []}
      orientation={props.orientation}
      stacked={props.stacked}
      height={props.height}
      unit={props.unit}
      showGrid={props.showGrid}
      showLegend={props.showLegend}
    />
  )),
  makeComponent("ComposedChart", ({ props }) => {
    const allSeries = Array.isArray(props.series) ? props.series : []
    return (
      <LazyComposedChart
        title={props.title}
        subtitle={props.subtitle}
        data={Array.isArray(props.data) ? props.data : []}
        xKey={props.xKey}
        bars={allSeries.filter((s: any) => s.type === "bar")}
        lines={allSeries.filter((s: any) => s.type !== "bar")}
        series={allSeries}
        height={props.height}
        unit={props.unit}
        showGrid={props.showGrid}
        showLegend={props.showLegend}
      />
    )
  }),
  makeComponent("ScatterChart", ({ props }) => (
    <LazyScatterChart
      title={props.title}
      subtitle={props.subtitle}
      data={(Array.isArray(props.data) ? props.data : []).map((p: any) => ({
        x: p.x,
        y: p.y,
        size: p.size,
        r: p.size,
        label: p.label,
        group: p.group,
      }))}
      xLabel={props.xLabel}
      yLabel={props.yLabel}
      height={props.height}
    />
  )),
  makeComponent("CandlestickChart", ({ props }) => (
    <LazyCandlestickChart
      title={props.title}
      subtitle={props.subtitle}
      data={Array.isArray(props.data) ? props.data : []}
      height={props.height}
      unit={props.unit}
      showVolume={(props.data ?? []).some((d: any) => typeof d.volume === "number")}
    />
  )),
  makeComponent("LiveLineChart", ({ props }) => (
    <LazyLiveLineChart
      title={props.title}
      subtitle={props.subtitle}
      points={Array.isArray(props.points) ? props.points : []}
      data={(Array.isArray(props.points) ? props.points : []).map((p: any) => ({
        label: String(p.t),
        value: p.value,
      }))}
      tone={props.tone}
      color={props.tone}
      height={props.height}
      unit={props.unit}
    />
  )),
  makeComponent("PieChart", ({ props }) => <LazyPieChart {...props} />),
  makeComponent("DonutChart", ({ props }) => <LazyDonutChart {...props} />),
  makeComponent("RadarChart", ({ props }) => (
    <LazyRadarChart
      title={props.title}
      subtitle={props.subtitle}
      axes={Array.isArray(props.axes) ? props.axes : []}
      series={(Array.isArray(props.series) ? props.series : []).map((s: any) => ({
        name: s.label,
        label: s.label,
        values: s.values,
        color: s.color,
      }))}
      maxValue={props.max}
      max={props.max}
      height={props.height}
    />
  )),
  makeComponent("RadialChart", ({ props }) => <LazyRadialChart {...props} />),
  makeComponent("RingChart", ({ props }) => (
    <LazyRingChart
      title={props.title}
      subtitle={props.subtitle}
      data={Array.isArray(props.rings) ? props.rings : []}
      rings={Array.isArray(props.rings) ? props.rings : []}
      size={props.size}
      height={props.size}
    />
  )),
  makeComponent("Gauge", ({ props }) => (
    <LazyGauge
      title={props.title}
      value={props.value}
      min={props.min}
      max={props.max}
      label={props.label}
      unit={props.unit}
      thresholds={(props.thresholds ?? []).map((t: any) => ({
        value: t.value,
        tone:
          t.tone === "good"
            ? ("good" as const)
            : t.tone === "warn"
              ? ("warn" as const)
              : t.tone === "bad"
                ? ("bad" as const)
                : undefined,
      }))}
    />
  )),
  makeComponent("SunburstChart", ({ props }) => <LazySunburstChart {...props} />),
  makeComponent("FunnelChart", ({ props }) => (
    <LazyFunnelChart
      title={props.title}
      subtitle={props.subtitle}
      stages={Array.isArray(props.stages) ? props.stages : []}
      data={Array.isArray(props.stages) ? props.stages : []}
      unit={props.unit}
    />
  )),
  makeComponent("HeatmapChart", ({ props }) => (
    <LazyHeatmapChart
      title={props.title}
      subtitle={props.subtitle}
      rows={Array.isArray(props.rows) ? props.rows : []}
      cols={Array.isArray(props.cols) ? props.cols : []}
      yLabels={Array.isArray(props.rows) ? props.rows : []}
      xLabels={Array.isArray(props.cols) ? props.cols : []}
      values={Array.isArray(props.values) ? props.values : []}
      cells={(Array.isArray(props.values) ? props.values : []).map((v: any) => ({
        x: v.col,
        y: v.row,
        value: v.value,
      }))}
      unit={props.unit}
    />
  )),
  makeComponent("SankeyChart", ({ props }) => <LazySankeyChart {...props} />),
  makeComponent("GanttChart", ({ props }) => (
    <LazyGanttChart
      title={props.title}
      subtitle={props.subtitle}
      tasks={(Array.isArray(props.tasks) ? props.tasks : []).map((t: any) => ({
        id: t.id,
        label: t.label,
        start: t.start,
        end: t.end,
        progress: t.progress,
        group: t.group,
        tone: t.tone,
      }))}
    />
  )),
  makeComponent("Sparkline", ({ props }) => (
    <LazySparkline
      data={Array.isArray(props.values) ? props.values : []}
      values={Array.isArray(props.values) ? props.values : []}
      tone={props.tone}
      color={props.tone}
      height={props.height}
    />
  )),
]

export const kikoOpenUILibrary = createLibrary({
  id: "kiko-openui",
  root: "Stack",
  components,
  componentGroups: KIKO_OPENUI_COMPONENT_GROUPS,
  actions: [...KIKO_OPENUI_ACTIONS],
  functions: [...KIKO_OPENUI_FUNCTIONS],
})
