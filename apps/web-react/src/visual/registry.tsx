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
      badgeTone={props.badgeTone}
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
    <VisualSplit ratio={props.ratio} gap={props.gap}>
      {renderChildren(props.children, renderNode)}
    </VisualSplit>
  )),
  makeComponent("Carousel", ({ props, renderNode }) => (
    <VisualCarousel title={props.title} itemWidth={props.itemWidth}>
      {renderChildren(props.children, renderNode)}
    </VisualCarousel>
  )),
  makeComponent("SectionHeader", ({ props }) => <VisualSectionHeader {...props} />),
  makeComponent("Divider", ({ props }) => <VisualDivider {...props} />),
  makeComponent("ListBlock", ({ props }) => <VisualListBlock {...props} />),

  // ── 2. Live Status & Motion ────────────────────────────────────────────────
  makeComponent("StatusBanner", ({ props }) => <VisualStatusBanner {...props} />),
  makeComponent("StatusCard", ({ props, renderNode }) => (
    <VisualStatusCard
      status={props.status}
      title={props.title}
      subtitle={props.subtitle}
      progress={props.progress}
      meta={props.meta}
    >
      {renderChildren(props.children, renderNode)}
    </VisualStatusCard>
  )),
  makeComponent("StepPipeline", ({ props }) => <VisualStepPipeline {...props} />),
  makeComponent("Timeline", ({ props }) => <VisualTimeline {...props} />),
  makeComponent("AnimatedMetric", ({ props }) => <VisualAnimatedMetric {...props} />),
  makeComponent("StatGrid", ({ props }) => <VisualStatGrid {...props} />),
  makeComponent("ProgressBar", ({ props }) => <VisualProgressBar {...props} />),
  makeComponent("ProgressRing", ({ props }) => <VisualProgressRing {...props} />),
  makeComponent("Meter", ({ props }) => <VisualMeter {...props} />),

  // ── 3. Data & Content ──────────────────────────────────────────────────────
  makeComponent("DataTable", ({ props }) => <VisualDataTable {...props} />),
  makeComponent("ComparisonCard", ({ props }) => <VisualComparisonCard {...props} />),
  makeComponent("KeyValueList", ({ props }) => <VisualKeyValueList {...props} />),
  makeComponent("Callout", ({ props }) => <VisualCallout {...props} />),
  makeComponent("EntityCard", ({ props }) => <VisualEntityCard {...props} />),
  makeComponent("LinkCard", ({ props }) => <VisualLinkCard {...props} />),
  makeComponent("ImageCard", ({ props }) => <VisualImageCard {...props} />),
  makeComponent("AvatarGroup", ({ props }) => <VisualAvatarGroup {...props} />),
  makeComponent("TagList", ({ props }) => <VisualTagList {...props} />),
  makeComponent("Badge", ({ props }) => <VisualBadge {...props} />),
  makeComponent("CodeSnippet", ({ props }) => <VisualCodeSnippet {...props} />),
  makeComponent("DiffView", ({ props }) => <VisualDiffView {...props} />),
  makeComponent("Text", ({ props }) => <VisualText {...props} />),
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
  makeComponent("LineChart", ({ props }) => <LazyLineChart {...props} />),
  makeComponent("AreaChart", ({ props }) => <LazyAreaChart {...props} />),
  makeComponent("BarChart", ({ props }) => <LazyBarChart {...props} />),
  makeComponent("ComposedChart", ({ props }) => <LazyComposedChart {...props} />),
  makeComponent("ScatterChart", ({ props }) => <LazyScatterChart {...props} />),
  makeComponent("CandlestickChart", ({ props }) => <LazyCandlestickChart {...props} />),
  makeComponent("LiveLineChart", ({ props }) => <LazyLiveLineChart {...props} />),
  makeComponent("PieChart", ({ props }) => <LazyPieChart {...props} />),
  makeComponent("DonutChart", ({ props }) => <LazyDonutChart {...props} />),
  makeComponent("RadarChart", ({ props }) => <LazyRadarChart {...props} />),
  makeComponent("RadialChart", ({ props }) => <LazyRadialChart {...props} />),
  makeComponent("RingChart", ({ props }) => <LazyRingChart {...props} />),
  makeComponent("Gauge", ({ props }) => <LazyGauge {...props} />),
  makeComponent("SunburstChart", ({ props }) => <LazySunburstChart {...props} />),
  makeComponent("FunnelChart", ({ props }) => <LazyFunnelChart {...props} />),
  makeComponent("HeatmapChart", ({ props }) => <LazyHeatmapChart {...props} />),
  makeComponent("SankeyChart", ({ props }) => <LazySankeyChart {...props} />),
  makeComponent("GanttChart", ({ props }) => <LazyGanttChart {...props} />),
  makeComponent("Sparkline", ({ props }) => <LazySparkline {...props} />),
]

export const kikoOpenUILibrary = createLibrary({
  id: "kiko-openui",
  root: "Stack",
  components,
  componentGroups: KIKO_OPENUI_COMPONENT_GROUPS,
  actions: [...KIKO_OPENUI_ACTIONS],
  functions: [...KIKO_OPENUI_FUNCTIONS],
})
