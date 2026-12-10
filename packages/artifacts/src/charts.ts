import type { ThemeSpec } from "./schema";
import {
  DEFAULT_ARTIFACT_THEME,
  resolveThemeVars,
  type ThemeAppearance,
} from "./theme";

export type EChartsOption = Record<string, unknown>;

export type ChartKind =
  | "line"
  | "area"
  | "bar"
  | "stacked-bar"
  | "pie"
  | "radar"
  | "scatter";

export interface BaseChartSpec {
  readonly title?: string;
  readonly subtitle?: string;
  readonly x?: string;
  readonly y?: string | readonly string[];
  readonly seriesNames?: readonly string[];
  readonly showLegend?: boolean;
  readonly showGrid?: boolean;
  readonly colors?: readonly string[];
}

export interface LineChartSpec extends BaseChartSpec {
  readonly smooth?: boolean;
  readonly glow?: boolean;
  readonly showSymbol?: boolean;
}

export interface AreaChartSpec extends BaseChartSpec {
  readonly smooth?: boolean;
  readonly glow?: boolean;
  readonly stack?: string;
  readonly showSymbol?: boolean;
}

export interface BarChartSpec extends BaseChartSpec {
  readonly hatched?: boolean;
  readonly horizontal?: boolean;
  readonly barMaxWidth?: number;
}

export interface StackedBarChartSpec extends BarChartSpec {
  readonly stack?: string;
}

export interface PieChartSpec extends BaseChartSpec {
  readonly nameField?: string;
  readonly valueField?: string;
  readonly donut?: boolean;
  readonly innerRadius?: string;
  readonly outerRadius?: string;
}

export interface RadarIndicatorSpec {
  readonly name: string;
  readonly field?: string;
  readonly max?: number;
}

export interface RadarChartSpec extends BaseChartSpec {
  readonly indicators?: readonly RadarIndicatorSpec[];
  readonly shape?: "polygon" | "circle";
}

export interface ScatterChartSpec extends BaseChartSpec {
  readonly sizeField?: string;
  readonly labelField?: string;
  readonly symbolSize?: number;
  readonly glow?: boolean;
}

export type ChartSpec =
  | ({ readonly kind: "line" } & LineChartSpec)
  | ({ readonly kind: "area" } & AreaChartSpec)
  | ({ readonly kind: "bar" } & BarChartSpec)
  | ({ readonly kind: "stacked-bar" } & StackedBarChartSpec)
  | ({ readonly kind: "pie" } & PieChartSpec)
  | ({ readonly kind: "radar" } & RadarChartSpec)
  | ({ readonly kind: "scatter" } & ScatterChartSpec);

export function withColorAlpha(color: string, alpha: number): string {
  const clamped = Math.max(0, Math.min(1, alpha));
  const alphaStr = Number(clamped.toFixed(3)).toString();
  const trimmed = color.trim();
  const lower = trimmed.toLowerCase();

  if (lower.startsWith("oklch(") && lower.endsWith(")")) {
    const inner = trimmed.slice(6, -1).trim();
    const slashIdx = inner.indexOf("/");
    const base = slashIdx >= 0 ? inner.slice(0, slashIdx).trim() : inner;
    return `oklch(${base} / ${alphaStr})`;
  }

  if (lower.startsWith("oklab(") && lower.endsWith(")")) {
    const inner = trimmed.slice(6, -1).trim();
    const slashIdx = inner.indexOf("/");
    const base = slashIdx >= 0 ? inner.slice(0, slashIdx).trim() : inner;
    return `oklab(${base} / ${alphaStr})`;
  }

  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    const r = Number.parseInt(trimmed.slice(1, 3), 16);
    const g = Number.parseInt(trimmed.slice(3, 5), 16);
    const b = Number.parseInt(trimmed.slice(5, 7), 16);
    return `rgba(${r}, ${g}, ${b}, ${alphaStr})`;
  }

  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const r = Number.parseInt(trimmed[1]! + trimmed[1]!, 16);
    const g = Number.parseInt(trimmed[2]! + trimmed[2]!, 16);
    const b = Number.parseInt(trimmed[3]! + trimmed[3]!, 16);
    return `rgba(${r}, ${g}, ${b}, ${alphaStr})`;
  }

  const rgbMatch = /^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)/i.exec(
    trimmed,
  );
  if (rgbMatch) {
    return `rgba(${rgbMatch[1]}, ${rgbMatch[2]}, ${rgbMatch[3]}, ${alphaStr})`;
  }

  return trimmed;
}

interface ResolvedChartContext {
  readonly vars: Record<string, string>;
  readonly palette: readonly string[];
  readonly radius: number;
  readonly font: string;
  readonly text: string;
  readonly muted: string;
  readonly border: string;
  readonly bg: string;
  readonly surface: string;
}

function resolveChartContext(
  spec: BaseChartSpec,
  theme: ThemeSpec = DEFAULT_ARTIFACT_THEME,
  appearance: ThemeAppearance = "dark",
): ResolvedChartContext {
  const vars = resolveThemeVars(theme, appearance);
  const defaultPalette = [
    vars["--art-chart-1"]!,
    vars["--art-chart-2"]!,
    vars["--art-chart-3"]!,
    vars["--art-chart-4"]!,
    vars["--art-chart-5"]!,
  ];
  const palette =
    spec.colors && spec.colors.length > 0 ? spec.colors : defaultPalette;
  const radius = Math.max(0, Math.min(theme.corners, 8));
  return {
    vars,
    palette,
    radius,
    font: vars["--art-font"]!,
    text: vars["--art-text"]!,
    muted: vars["--art-muted"]!,
    border: vars["--art-border"]!,
    bg: vars["--art-bg"]!,
    surface: vars["--art-surface"]!,
  };
}

function toNumeric(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function resolveFields(
  spec: BaseChartSpec,
  rows: readonly Record<string, unknown>[],
): { readonly xField: string; readonly yFields: readonly string[] } {
  // Union of keys across ALL rows (later rows may carry fields the first lacks).
  const keys: string[] = [];
  const seenKeys = new Set<string>();
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        keys.push(key);
      }
    }
  }
  const xField = spec.x ?? keys[0] ?? "x";
  let yFields: readonly string[];
  if (typeof spec.y === "string") {
    yFields = [spec.y];
  } else if (Array.isArray(spec.y) && spec.y.length > 0) {
    yFields = spec.y;
  } else {
    const numericKeys = keys.filter(
      (k) => k !== xField && rows.some((row) => toNumeric(row[k]) !== null),
    );
    yFields =
      numericKeys.length > 0
        ? numericKeys
        : keys.filter((k) => k !== xField).slice(0, 1);
    if (yFields.length === 0) yFields = ["y"];
  }
  return { xField, yFields };
}

function buildTitle(
  spec: BaseChartSpec,
  ctx: ResolvedChartContext,
): Record<string, unknown> | undefined {
  if (!spec.title && !spec.subtitle) return undefined;
  return {
    text: spec.title,
    subtext: spec.subtitle,
    left: 0,
    top: 0,
    textStyle: {
      color: ctx.text,
      fontFamily: ctx.font,
      fontSize: 15,
      fontWeight: 600,
    },
    subtextStyle: {
      color: ctx.muted,
      fontFamily: ctx.font,
      fontSize: 12,
    },
  };
}

function buildLegend(
  spec: BaseChartSpec,
  ctx: ResolvedChartContext,
  seriesCount: number,
): Record<string, unknown> | undefined {
  const show = spec.showLegend ?? seriesCount > 1;
  if (!show) return undefined;
  return {
    show: true,
    top: spec.title ? 28 : 0,
    right: 0,
    icon: "roundRect",
    itemWidth: 10,
    itemHeight: 10,
    itemGap: 14,
    textStyle: {
      color: ctx.muted,
      fontFamily: ctx.font,
      fontSize: 12,
    },
  };
}

function buildTooltip(
  ctx: ResolvedChartContext,
  trigger: "axis" | "item",
  pointerType: "line" | "shadow" | "cross" = "line",
): Record<string, unknown> {
  return {
    trigger,
    backgroundColor: ctx.surface,
    borderColor: ctx.border,
    borderWidth: 1,
    padding: [8, 12],
    textStyle: {
      color: ctx.text,
      fontFamily: ctx.font,
      fontSize: 12,
    },
    ...(trigger === "axis"
      ? {
          axisPointer: {
            type: pointerType,
            lineStyle: {
              color: withColorAlpha(ctx.muted, 0.45),
              width: 1,
              type: "dashed",
            },
            shadowStyle: {
              color: withColorAlpha(ctx.muted, 0.1),
            },
            crossStyle: {
              color: withColorAlpha(ctx.muted, 0.45),
            },
          },
        }
      : {}),
  };
}

function buildCartesianAxes(
  categories: readonly string[],
  ctx: ResolvedChartContext,
  options: { readonly showGrid?: boolean; readonly horizontal?: boolean; readonly boundaryGap?: boolean } = {},
): { readonly xAxis: Record<string, unknown>; readonly yAxis: Record<string, unknown> } {
  const showGrid = options.showGrid ?? true;
  const categoryAxis: Record<string, unknown> = {
    type: "category",
    data: [...categories],
    boundaryGap: options.boundaryGap ?? true,
    axisLine: { lineStyle: { color: ctx.border } },
    axisTick: { show: false },
    axisLabel: {
      color: ctx.muted,
      fontFamily: ctx.font,
      fontSize: 11,
      margin: 10,
    },
  };

  const valueAxis: Record<string, unknown> = {
    type: "value",
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel: {
      color: ctx.muted,
      fontFamily: ctx.font,
      fontSize: 11,
    },
    splitLine: {
      show: showGrid,
      lineStyle: {
        color: withColorAlpha(ctx.border, 0.65),
        type: "dashed",
      },
    },
  };

  return options.horizontal
    ? { xAxis: valueAxis, yAxis: categoryAxis }
    : { xAxis: categoryAxis, yAxis: valueAxis };
}

function buildGrid(spec: BaseChartSpec, hasLegend: boolean): Record<string, unknown> {
  const top = spec.title ? (hasLegend ? 64 : 44) : hasLegend ? 36 : 16;
  return {
    top,
    right: 16,
    bottom: 12,
    left: 12,
    containLabel: true,
  };
}

function buildHatchDecal(ctx: ResolvedChartContext): Record<string, unknown> {
  return {
    symbol: "rect",
    dashArrayX: [1, 0],
    dashArrayY: [2, 5],
    rotation: -Math.PI / 4,
    color: withColorAlpha(ctx.bg, 0.35),
  };
}

function colorAt(palette: readonly string[], index: number): string {
  return palette[index % palette.length]!;
}

export function buildLineChartOption(
  spec: LineChartSpec,
  rows: readonly Record<string, unknown>[],
  theme: ThemeSpec = DEFAULT_ARTIFACT_THEME,
  appearance: ThemeAppearance = "dark",
): EChartsOption {
  const ctx = resolveChartContext(spec, theme, appearance);
  const { xField, yFields } = resolveFields(spec, rows);
  const categories = rows.map((row) => String(row[xField] ?? ""));
  const legend = buildLegend(spec, ctx, yFields.length);
  const axes = buildCartesianAxes(categories, ctx, {
    showGrid: spec.showGrid,
    boundaryGap: false,
  });

  const series = yFields.map((field, index) => {
    const color = colorAt(ctx.palette, index);
    return {
      name: spec.seriesNames?.[index] ?? field,
      type: "line",
      smooth: spec.smooth ?? true,
      showSymbol: spec.showSymbol ?? false,
      symbol: "circle",
      symbolSize: 6,
      data: rows.map((row) => toNumeric(row[field])),
      itemStyle: { color },
      lineStyle: {
        width: 2.5,
        color,
        ...(spec.glow
          ? {
              shadowBlur: 12,
              shadowColor: withColorAlpha(color, 0.45),
              shadowOffsetY: 3,
            }
          : {}),
      },
      emphasis: {
        focus: "series",
      },
    };
  });

  return {
    backgroundColor: "transparent",
    color: [...ctx.palette],
    textStyle: { fontFamily: ctx.font, color: ctx.text },
    ...(buildTitle(spec, ctx) ? { title: buildTitle(spec, ctx) } : {}),
    ...(legend ? { legend } : {}),
    tooltip: buildTooltip(ctx, "axis", "line"),
    grid: buildGrid(spec, Boolean(legend)),
    ...axes,
    series,
  };
}

export function buildAreaChartOption(
  spec: AreaChartSpec,
  rows: readonly Record<string, unknown>[],
  theme: ThemeSpec = DEFAULT_ARTIFACT_THEME,
  appearance: ThemeAppearance = "dark",
): EChartsOption {
  const ctx = resolveChartContext(spec, theme, appearance);
  const { xField, yFields } = resolveFields(spec, rows);
  const categories = rows.map((row) => String(row[xField] ?? ""));
  const legend = buildLegend(spec, ctx, yFields.length);
  const axes = buildCartesianAxes(categories, ctx, {
    showGrid: spec.showGrid,
    boundaryGap: false,
  });
  const glow = spec.glow ?? true;

  const series = yFields.map((field, index) => {
    const color = colorAt(ctx.palette, index);
    return {
      name: spec.seriesNames?.[index] ?? field,
      type: "line",
      smooth: spec.smooth ?? true,
      showSymbol: spec.showSymbol ?? false,
      symbol: "circle",
      symbolSize: 6,
      ...(spec.stack ? { stack: spec.stack } : {}),
      data: rows.map((row) => toNumeric(row[field])),
      itemStyle: { color },
      lineStyle: {
        width: 2.5,
        color,
        ...(glow
          ? {
              shadowBlur: 14,
              shadowColor: withColorAlpha(color, 0.48),
              shadowOffsetY: 4,
            }
          : {}),
      },
      areaStyle: {
        color: {
          type: "linear",
          x: 0,
          y: 0,
          x2: 0,
          y2: 1,
          colorStops: [
            { offset: 0, color: withColorAlpha(color, 0.4) },
            { offset: 1, color: withColorAlpha(color, 0.02) },
          ],
        },
      },
      emphasis: {
        focus: "series",
      },
    };
  });

  return {
    backgroundColor: "transparent",
    color: [...ctx.palette],
    textStyle: { fontFamily: ctx.font, color: ctx.text },
    ...(buildTitle(spec, ctx) ? { title: buildTitle(spec, ctx) } : {}),
    ...(legend ? { legend } : {}),
    tooltip: buildTooltip(ctx, "axis", "line"),
    grid: buildGrid(spec, Boolean(legend)),
    ...axes,
    series,
  };
}

export function buildBarChartOption(
  spec: BarChartSpec,
  rows: readonly Record<string, unknown>[],
  theme: ThemeSpec = DEFAULT_ARTIFACT_THEME,
  appearance: ThemeAppearance = "dark",
): EChartsOption {
  const ctx = resolveChartContext(spec, theme, appearance);
  const { xField, yFields } = resolveFields(spec, rows);
  const categories = rows.map((row) => String(row[xField] ?? ""));
  const legend = buildLegend(spec, ctx, yFields.length);
  const horizontal = spec.horizontal ?? false;
  const axes = buildCartesianAxes(categories, ctx, {
    showGrid: spec.showGrid,
    horizontal,
    boundaryGap: true,
  });
  const borderRadius = horizontal
    ? [0, ctx.radius, ctx.radius, 0]
    : [ctx.radius, ctx.radius, 0, 0];

  const series = yFields.map((field, index) => {
    const color = colorAt(ctx.palette, index);
    return {
      name: spec.seriesNames?.[index] ?? field,
      type: "bar",
      barMaxWidth: spec.barMaxWidth ?? 40,
      data: rows.map((row) => toNumeric(row[field])),
      itemStyle: {
        color,
        borderRadius,
        ...(spec.hatched ? { decal: buildHatchDecal(ctx) } : {}),
      },
      emphasis: {
        focus: "series",
      },
    };
  });

  return {
    backgroundColor: "transparent",
    color: [...ctx.palette],
    textStyle: { fontFamily: ctx.font, color: ctx.text },
    ...(spec.hatched ? { aria: { enabled: true, decal: { show: true } } } : {}),
    ...(buildTitle(spec, ctx) ? { title: buildTitle(spec, ctx) } : {}),
    ...(legend ? { legend } : {}),
    tooltip: buildTooltip(ctx, "axis", "shadow"),
    grid: buildGrid(spec, Boolean(legend)),
    ...axes,
    series,
  };
}

export function buildStackedBarOption(
  spec: StackedBarChartSpec,
  rows: readonly Record<string, unknown>[],
  theme: ThemeSpec = DEFAULT_ARTIFACT_THEME,
  appearance: ThemeAppearance = "dark",
): EChartsOption {
  const ctx = resolveChartContext(spec, theme, appearance);
  const { xField, yFields } = resolveFields(spec, rows);
  const categories = rows.map((row) => String(row[xField] ?? ""));
  const legend = buildLegend(spec, ctx, yFields.length);
  const horizontal = spec.horizontal ?? false;
  const stackName = spec.stack ?? "total";
  const axes = buildCartesianAxes(categories, ctx, {
    showGrid: spec.showGrid,
    horizontal,
    boundaryGap: true,
  });

  const series = yFields.map((field, index) => {
    const color = colorAt(ctx.palette, index);
    const isTop = index === yFields.length - 1;
    const borderRadius = isTop
      ? horizontal
        ? [0, ctx.radius, ctx.radius, 0]
        : [ctx.radius, ctx.radius, 0, 0]
      : 0;

    return {
      name: spec.seriesNames?.[index] ?? field,
      type: "bar",
      stack: stackName,
      barMaxWidth: spec.barMaxWidth ?? 44,
      data: rows.map((row) => toNumeric(row[field])),
      itemStyle: {
        color,
        borderRadius,
        ...(spec.hatched ? { decal: buildHatchDecal(ctx) } : {}),
      },
      emphasis: {
        focus: "series",
      },
    };
  });

  return {
    backgroundColor: "transparent",
    color: [...ctx.palette],
    textStyle: { fontFamily: ctx.font, color: ctx.text },
    ...(spec.hatched ? { aria: { enabled: true, decal: { show: true } } } : {}),
    ...(buildTitle(spec, ctx) ? { title: buildTitle(spec, ctx) } : {}),
    ...(legend ? { legend } : {}),
    tooltip: buildTooltip(ctx, "axis", "shadow"),
    grid: buildGrid(spec, Boolean(legend)),
    ...axes,
    series,
  };
}

export function buildPieChartOption(
  spec: PieChartSpec,
  rows: readonly Record<string, unknown>[],
  theme: ThemeSpec = DEFAULT_ARTIFACT_THEME,
  appearance: ThemeAppearance = "dark",
): EChartsOption {
  const ctx = resolveChartContext(spec, theme, appearance);
  const { xField, yFields } = resolveFields(spec, rows);
  const nameField = spec.nameField ?? xField;
  const valueField = spec.valueField ?? yFields[0] ?? "value";
  const donut = spec.donut ?? true;
  const radius = donut
    ? [spec.innerRadius ?? "48%", spec.outerRadius ?? "76%"]
    : ["0%", spec.outerRadius ?? "76%"];
  const legend = buildLegend(
    { ...spec, showLegend: spec.showLegend ?? true },
    ctx,
    rows.length,
  );

  const data = rows.map((row, index) => ({
    name: String(row[nameField] ?? `Item ${index + 1}`),
    value: Math.max(0, toNumeric(row[valueField]) ?? 0),
    itemStyle: { color: colorAt(ctx.palette, index) },
  }));

  return {
    backgroundColor: "transparent",
    color: [...ctx.palette],
    textStyle: { fontFamily: ctx.font, color: ctx.text },
    ...(buildTitle(spec, ctx) ? { title: buildTitle(spec, ctx) } : {}),
    ...(legend ? { legend } : {}),
    tooltip: buildTooltip(ctx, "item"),
    series: [
      {
        name: spec.title ?? valueField,
        type: "pie",
        radius,
        center: ["50%", spec.title ? "56%" : "52%"],
        avoidLabelOverlap: true,
        itemStyle: {
          borderRadius: ctx.radius,
          borderColor: ctx.bg,
          borderWidth: 2,
        },
        label: {
          color: ctx.muted,
          fontFamily: ctx.font,
          fontSize: 11,
        },
        emphasis: {
          scale: true,
          scaleSize: 4,
        },
        data,
      },
    ],
  };
}

export function buildRadarChartOption(
  spec: RadarChartSpec,
  rows: readonly Record<string, unknown>[],
  theme: ThemeSpec = DEFAULT_ARTIFACT_THEME,
  appearance: ThemeAppearance = "dark",
): EChartsOption {
  const ctx = resolveChartContext(spec, theme, appearance);
  const { xField, yFields } = resolveFields(spec, rows);
  const legend = buildLegend(spec, ctx, yFields.length);

  const indicators =
    spec.indicators && spec.indicators.length > 0
      ? spec.indicators.map((ind) => ({
          name: ind.name,
          ...(ind.max !== undefined ? { max: ind.max } : {}),
        }))
      : rows.map((row, index) => {
          const maxVal = yFields.reduce((acc, field) => {
            const v = toNumeric(row[field]) ?? 0;
            return Math.max(acc, v);
          }, 0);
          return {
            name: String(row[xField] ?? `Axis ${index + 1}`),
            max: maxVal > 0 ? Math.ceil(maxVal * 1.15) : 100,
          };
        });

  const seriesData = yFields.map((field, index) => {
    const color = colorAt(ctx.palette, index);
    return {
      name: spec.seriesNames?.[index] ?? field,
      value: rows.map((row) => toNumeric(row[field]) ?? 0),
      symbol: "circle",
      symbolSize: 5,
      itemStyle: { color },
      lineStyle: { width: 2, color },
      areaStyle: { color: withColorAlpha(color, 0.22) },
    };
  });

  return {
    backgroundColor: "transparent",
    color: [...ctx.palette],
    textStyle: { fontFamily: ctx.font, color: ctx.text },
    ...(buildTitle(spec, ctx) ? { title: buildTitle(spec, ctx) } : {}),
    ...(legend ? { legend } : {}),
    tooltip: buildTooltip(ctx, "item"),
    radar: {
      shape: spec.shape ?? "polygon",
      indicator: indicators,
      axisName: {
        color: ctx.muted,
        fontFamily: ctx.font,
        fontSize: 11,
      },
      splitLine: {
        lineStyle: { color: withColorAlpha(ctx.border, 0.75) },
      },
      splitArea: {
        areaStyle: {
          color: [
            withColorAlpha(ctx.surface, 0.25),
            withColorAlpha(ctx.surface, 0.08),
          ],
        },
      },
      axisLine: {
        lineStyle: { color: withColorAlpha(ctx.border, 0.75) },
      },
    },
    series: [
      {
        type: "radar",
        data: seriesData,
      },
    ],
  };
}

export function buildScatterChartOption(
  spec: ScatterChartSpec,
  rows: readonly Record<string, unknown>[],
  theme: ThemeSpec = DEFAULT_ARTIFACT_THEME,
  appearance: ThemeAppearance = "dark",
): EChartsOption {
  const ctx = resolveChartContext(spec, theme, appearance);
  const { xField, yFields } = resolveFields(spec, rows);
  const legend = buildLegend(spec, ctx, yFields.length);
  const glow = spec.glow ?? true;
  const baseSymbolSize = spec.symbolSize ?? 10;

  const series = yFields.map((field, index) => {
    const color = colorAt(ctx.palette, index);
    const points = rows
      .map((row) => {
        const xv = toNumeric(row[xField]);
        const yv = toNumeric(row[field]);
        if (xv === null || yv === null) return null;
        const sizeVal = spec.sizeField ? toNumeric(row[spec.sizeField]) : null;
        const label = spec.labelField ? String(row[spec.labelField] ?? "") : undefined;
        return {
          value: sizeVal !== null ? [xv, yv, sizeVal] : [xv, yv],
          ...(label !== undefined ? { name: label } : {}),
          ...(sizeVal !== null
            ? { symbolSize: Math.max(6, Math.min(36, Math.sqrt(Math.max(0, sizeVal)) * 2 + 6)) }
            : {}),
        };
      })
      .filter((point): point is NonNullable<typeof point> => point !== null);

    return {
      name: spec.seriesNames?.[index] ?? field,
      type: "scatter",
      symbolSize: baseSymbolSize,
      data: points,
      itemStyle: {
        color: withColorAlpha(color, 0.8),
        borderColor: color,
        borderWidth: 1.5,
        ...(glow
          ? {
              shadowBlur: 10,
              shadowColor: withColorAlpha(color, 0.4),
            }
          : {}),
      },
      emphasis: {
        scale: 1.35,
      },
    };
  });

  return {
    backgroundColor: "transparent",
    color: [...ctx.palette],
    textStyle: { fontFamily: ctx.font, color: ctx.text },
    ...(buildTitle(spec, ctx) ? { title: buildTitle(spec, ctx) } : {}),
    ...(legend ? { legend } : {}),
    tooltip: buildTooltip(ctx, "item"),
    grid: buildGrid(spec, Boolean(legend)),
    xAxis: {
      type: "value",
      axisLine: { lineStyle: { color: ctx.border } },
      axisTick: { show: false },
      axisLabel: { color: ctx.muted, fontFamily: ctx.font, fontSize: 11 },
      splitLine: {
        show: spec.showGrid ?? true,
        lineStyle: { color: withColorAlpha(ctx.border, 0.65), type: "dashed" },
      },
    },
    yAxis: {
      type: "value",
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { color: ctx.muted, fontFamily: ctx.font, fontSize: 11 },
      splitLine: {
        show: spec.showGrid ?? true,
        lineStyle: { color: withColorAlpha(ctx.border, 0.65), type: "dashed" },
      },
    },
    series,
  };
}

export function buildChartOption(
  spec: ChartSpec,
  rows: readonly Record<string, unknown>[],
  theme: ThemeSpec = DEFAULT_ARTIFACT_THEME,
  appearance: ThemeAppearance = "dark",
): EChartsOption {
  switch (spec.kind) {
    case "line":
      return buildLineChartOption(spec, rows, theme, appearance);
    case "area":
      return buildAreaChartOption(spec, rows, theme, appearance);
    case "bar":
      return buildBarChartOption(spec, rows, theme, appearance);
    case "stacked-bar":
      return buildStackedBarOption(spec, rows, theme, appearance);
    case "pie":
      return buildPieChartOption(spec, rows, theme, appearance);
    case "radar":
      return buildRadarChartOption(spec, rows, theme, appearance);
    case "scatter":
      return buildScatterChartOption(spec, rows, theme, appearance);
    default: {
      const _exhaustive: never = spec;
      return _exhaustive;
    }
  }
}
