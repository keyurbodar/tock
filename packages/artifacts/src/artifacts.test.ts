import { describe, expect, test } from "bun:test";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import {
  ArtifactCheckpoint,
  ArtifactDagCycleError,
  ArtifactFormat,
  ArtifactKind,
  ArtifactManifest,
  CHART_PALETTES,
  DEFAULT_ARTIFACT_THEME,
  DEFAULT_PALETTE_ID,
  DESIGN_SYSTEM_PRESETS,
  FONT_PRESETS,
  PAGE_COLOR_PRESETS,
  ProvenanceEntry,
  ProvenanceMap,
  RefreshPolicy,
  buildAreaChartOption,
  buildArtifactThemeCss,
  buildBarChartOption,
  buildChartOption,
  buildLineChartOption,
  buildPieChartOption,
  buildRadarChartOption,
  buildScatterChartOption,
  buildStackedBarOption,
  coerceRowNumbers,
  compileDataMarkdown,
  csvParse,
  cumsum,
  deviation,
  extent,
  format,
  formatArtifactValue,
  greatest,
  group,
  hashNode,
  least,
  mean,
  median,
  quantile,
  resolveThemeVars,
  rollup,
  runArtifactDag,
  sort,
  stableSerialize,
  sum,
  timeFormat,
  timeParse,
  topologicalTiers,
  tsvParse,
  type ChartSpec,
  type FormulaNode,
  type SourceSpec,
  type ThemeSpec,
} from "./index";

describe("schema", () => {
  test("decodes valid ArtifactManifest, ProvenanceMap, and ArtifactCheckpoint", () => {
    const manifestInput = {
      id: "art_1",
      slug: "q4-revenue",
      title: "Q4 Revenue",
      kind: "data",
      format: "dashboard",
      channelId: "ch_sales",
      refreshPolicy: "1h",
      publishedVersion: 2,
      activeDraftId: "draft_3",
      theme: {
        ...DEFAULT_ARTIFACT_THEME,
        palette: "custom",
        customPalette: {
          light: {
            "chart-1": "#111111",
            "chart-2": "#222222",
            "chart-3": "#333333",
            "chart-4": "#444444",
            "chart-5": "#555555",
          },
          dark: {
            "chart-1": "#aaaaaa",
            "chart-2": "#bbbbbb",
            "chart-3": "#cccccc",
            "chart-4": "#dddddd",
            "chart-5": "#eeeeee",
          },
        },
      },
      sources: [
        {
          id: "sales",
          name: "Sales CSV",
          description: "Daily revenue",
          kind: "csv",
          path: "data/sales.csv",
        },
        {
          id: "mcp_metrics",
          name: "Warehouse Query",
          kind: "mcp",
          server: "postgres",
          tool: "query",
          args: { sql: "select 1" },
        },
      ],
      formulas: [
        {
          id: "totals",
          name: "Totals",
          inputs: ["sales"],
          code: "return [{ total: sum(sales, r => r.rev) }]",
        },
      ],
      entryFile: "index.html",
      createdAt: 1700000000000,
      updatedAt: 1700000001000,
    };

    const decoded = Schema.decodeUnknownSync(ArtifactManifest)(manifestInput);
    expect(decoded.id).toBe("art_1");
    expect(decoded.kind).toBe("data");
    expect(decoded.format).toBe("dashboard");
    expect(decoded.theme.palette).toBe("custom");
    expect(decoded.sources).toHaveLength(2);
    expect(decoded.formulas).toHaveLength(1);

    const provenanceInput = {
      sales: {
        id: "sales",
        name: "Sales CSV",
        kind: "source",
        columns: ["day", "rev"],
        rows: [{ day: "2026-01-01", rev: 1200 }],
        rowCount: 1,
        hash: "abc123",
        updatedAt: 1700000001000,
        durationMs: 12,
        cached: false,
      },
    };
    const decodedProv = Schema.decodeUnknownSync(ProvenanceMap)(provenanceInput);
    expect(decodedProv.sales?.rowCount).toBe(1);

    const checkpoint = Schema.decodeSync(ArtifactCheckpoint)({
      version: 2,
      artifactId: "art_1",
      summary: "Added regional breakdown",
      createdAt: 1700000002000,
      manifestHash: "deadbeef",
    });
    expect(checkpoint.version).toBe(2);
  });

  test("rejects invalid literals on schemas", () => {
    expect(() => Schema.decodeUnknownSync(ArtifactKind)("spreadsheet")).toThrow();
    expect(() => Schema.decodeUnknownSync(ArtifactFormat)("deck")).toThrow();
    expect(() => Schema.decodeUnknownSync(RefreshPolicy)("2m")).toThrow();
    expect(() =>
      Schema.decodeUnknownSync(ProvenanceEntry)({
        id: "x",
        name: "x",
        kind: "invalid",
        columns: [],
        rows: [],
        rowCount: 0,
        hash: "",
        updatedAt: 0,
        durationMs: 0,
        cached: false,
      }),
    ).toThrow();
  });
});

describe("theme", () => {
  test("defaults to bklit-ui sunset palette with exact OKLCH tokens", () => {
    expect(DEFAULT_PALETTE_ID).toBe("sunset");
    expect(DEFAULT_ARTIFACT_THEME).toEqual({
      designSystem: "default",
      palette: "sunset",
      pageColor: "default",
      font: "default",
      corners: 8,
      textSize: "md",
    });

    const darkVars = resolveThemeVars(DEFAULT_ARTIFACT_THEME, "dark");
    expect(darkVars["--art-chart-1"]).toBe("oklch(0.75 0.183 55.934)");
    expect(darkVars["--art-chart-2"]).toBe("oklch(0.712 0.194 13.428)");
    expect(darkVars["--art-chart-3"]).toBe("oklch(0.879 0.169 91.605)");
    expect(darkVars["--art-chart-4"]).toBe("oklch(0.714 0.203 305.504)");
    expect(darkVars["--art-chart-5"]).toBe("oklch(0.899 0.061 343.231)");
    expect(darkVars["--art-radius"]).toBe("8px");
    expect(darkVars["--art-scale"]).toBe("1");

    const lightVars = resolveThemeVars(DEFAULT_ARTIFACT_THEME, "light");
    expect(lightVars["--art-chart-1"]).toBe("oklch(0.705 0.213 47.604)");
    expect(lightVars["--art-chart-2"]).toBe("oklch(0.645 0.246 16.439)");
    expect(lightVars["--art-chart-3"]).toBe("oklch(0.828 0.189 84.429)");
    expect(lightVars["--art-chart-4"]).toBe("oklch(0.627 0.265 303.9)");
    expect(lightVars["--art-chart-5"]).toBe("oklch(0.823 0.12 346.018)");
  });

  test("includes all palette and style presets and supports customPalette + CSS generation", () => {
    for (const id of ["sunset", "grove", "vivid", "ocean", "editorial", "monochrome"]) {
      expect(CHART_PALETTES[id]).toBeDefined();
    }
    expect(DESIGN_SYSTEM_PRESETS.editorial).toBeDefined();
    expect(PAGE_COLOR_PRESETS.warm).toBeDefined();
    expect(FONT_PRESETS.mono).toBeDefined();

    const customTheme: ThemeSpec = {
      designSystem: "technical",
      palette: "custom",
      customPalette: {
        light: {
          "chart-1": "#c2410c",
          "chart-2": "#0f766e",
          "chart-3": "#1d4ed8",
          "chart-4": "#7e22ce",
          "chart-5": "#be123c",
        },
        dark: {
          "chart-1": "#fb923c",
          "chart-2": "#2dd4bf",
          "chart-3": "#60a5fa",
          "chart-4": "#c084fc",
          "chart-5": "#fb7185",
        },
      },
      pageColor: "#0b0f19",
      font: "mono",
      corners: 14,
      textSize: "lg",
    };

    const darkVars = resolveThemeVars(customTheme, "dark");
    expect(darkVars["--art-chart-1"]).toBe("#fb923c");
    expect(darkVars["--art-bg"]).toBe("#0b0f19");
    expect(darkVars["--art-radius"]).toBe("14px");
    expect(darkVars["--art-scale"]).toBe("1.125");

    const css = buildArtifactThemeCss(customTheme);
    expect(css).toContain(":root {");
    expect(css).toContain('.light, [data-theme="light"] {');
    expect(css).toContain("--art-chart-1: #fb923c;");
    expect(css).toContain("--art-chart-1: #c2410c;");
    expect(css).toContain("--art-positive:");
    expect(css).toContain("--art-negative:");
  });
});

describe("d3-helpers", () => {
  test("parses CSV/TSV, coerces row numbers safely, and runs d3-array stats", () => {
    const rawCsv = "date,zip,region,revenue,growth\n2026-01-01,00123,US,1250.5,0.12\n2026-01-02,07001,EU,850,-0.05";
    const parsed = csvParse(rawCsv).map(coerceRowNumbers);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toEqual({
      date: "2026-01-01",
      zip: "00123",
      region: "US",
      revenue: 1250.5,
      growth: 0.12,
    });
    expect(coerceRowNumbers({ a: "", b: "0", c: "-42.5", d: "1e3", e: "007", f: true })).toEqual({
      a: "",
      b: 0,
      c: -42.5,
      d: 1000,
      e: "007",
      f: true,
    });

    const tsv = tsvParse("k\tv\nx\t10\ny\t20").map(coerceRowNumbers);
    expect(sum(tsv, (d) => Number(d.v))).toBe(30);

    const nums = [10, 20, 30, 40, 50];
    expect(sum(nums)).toBe(150);
    expect(mean(nums)).toBe(30);
    expect(median(nums)).toBe(30);
    expect(quantile(nums, 0.5)).toBe(30);
    expect(extent(nums)).toEqual([10, 50]);
    expect(Array.from(cumsum([1, 2, 3]))).toEqual([1, 3, 6]);
    expect(sort([3, 1, 2])).toEqual([1, 2, 3]);
    expect(greatest(nums)).toBe(50);
    expect(least(nums)).toBe(10);
    expect(deviation(nums)).toBeGreaterThan(0);

    const grouped = group(parsed, (r) => String(r.region));
    expect(grouped.get("US")?.length).toBe(1);
    const rolled = rollup(
      parsed,
      (v) => sum(v, (r) => Number(r.revenue)),
      (r) => String(r.region),
    );
    expect(rolled.get("EU")).toBe(850);

    expect(format(",.0f")(12345)).toBe("12,345");
    const parseIso = timeParse("%Y-%m-%d");
    const dt = parseIso("2026-12-07");
    expect(dt).not.toBeNull();
    expect(timeFormat("%Y/%m/%d")(dt!)).toBe("2026/12/07");
  });

  test("formats artifact values for named formats and raw d3-format specifiers", () => {
    expect(formatArtifactValue(null, "currency")).toBe("—");
    expect(formatArtifactValue(undefined)).toBe("—");
    expect(formatArtifactValue(Number.NaN, "int")).toBe("—");
    expect(formatArtifactValue(1_500_000, "compact")).toBe("1.5M");
    expect(formatArtifactValue(2_340_000_000, "compact")).toBe("2.34B");
    expect(formatArtifactValue(42.5, "compact")).toBe("42.5");
    expect(formatArtifactValue(1234.6, "int")).toBe("1,235");
    expect(formatArtifactValue(1234.5, "decimal")).toBe("1,234.50");
    expect(formatArtifactValue(0.125, "percent")).toBe("12.5%");
    expect(formatArtifactValue(0.125, "signedPercent")).toBe("+12.5%");
    expect(formatArtifactValue(-0.042, "signedPercent")).toBe("\u22124.2%");
    expect(formatArtifactValue(1234.5, "currency")).toBe("$1,234.50");
    expect(formatArtifactValue("2026-12-07", "date")).toBe("Dec 7, 2026");
    expect(formatArtifactValue(12345.67, ",.0f")).toBe("12,346");
    expect(formatArtifactValue(0.256, ".1%")).toBe("25.6%");
    expect(formatArtifactValue(0.082, "+.1%")).toBe("+8.2%");
  });
});

describe("dag", () => {
  test("executes independent tiers in parallel and respects topological order", async () => {
    const sources: SourceSpec[] = [
      { id: "s1", name: "Source 1", kind: "inline" },
      { id: "s2", name: "Source 2", kind: "inline" },
    ];
    const formulas: FormulaNode[] = [
      { id: "f_join", name: "Join", inputs: ["f1", "f2"], code: "join" },
      { id: "f1", name: "Formula 1", inputs: ["s1"], code: "f1" },
      { id: "f2", name: "Formula 2", inputs: ["s2"], code: "f2" },
    ];

    const sorted = topologicalTiers(formulas);
    expect(sorted.ok).toBe(true);
    if (sorted.ok) {
      expect(sorted.tiers).toHaveLength(2);
      expect(sorted.tiers[0]!.map((f) => f.id).sort()).toEqual(["f1", "f2"]);
      expect(sorted.tiers[1]!.map((f) => f.id)).toEqual(["f_join"]);
    }

    let inFlight = 0;
    let maxInFlight = 0;
    const executionOrder: string[] = [];

    const result = await Effect.runPromise(
      runArtifactDag({
        sources,
        formulas,
        concurrency: 4,
        loadSource: (source) =>
          Effect.gen(function* () {
            inFlight += 1;
            maxInFlight = Math.max(maxInFlight, inFlight);
            yield* Effect.sleep(Duration.millis(25));
            inFlight -= 1;
            executionOrder.push(source.id);
            return [{ v: source.id === "s1" ? 10 : 20 }];
          }),
        evalFormula: (formula, args) =>
          Effect.gen(function* () {
            inFlight += 1;
            maxInFlight = Math.max(maxInFlight, inFlight);
            yield* Effect.sleep(Duration.millis(25));
            inFlight -= 1;
            executionOrder.push(formula.id);
            if (formula.id === "f_join") {
              const a = Number(args[0]?.[0]?.v ?? 0);
              const b = Number(args[1]?.[0]?.v ?? 0);
              return [{ total: a + b }];
            }
            const base = Number(args[0]?.[0]?.v ?? 0);
            return [{ v: base * 2 }];
          }),
      }),
    );

    expect(maxInFlight).toBeGreaterThanOrEqual(2);
    expect(executionOrder[executionOrder.length - 1]).toBe("f_join");
    expect(result.f_join?.rows).toEqual([{ total: 60 }]);
    expect(result.f_join?.columns).toEqual(["total"]);
    expect(result.f_join?.cached).toBe(false);
  });

  test("memoizes unchanged sources and formulas via SHA-256 hashNode and invalidates on changes", async () => {
    const h1 = await hashNode({ b: 2, a: 1 });
    const h2 = await hashNode({ a: 1, b: 2 });
    expect(h1).toBe(h2);
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    expect(stableSerialize({ z: 1, a: 2 })).toBe('{"a":2,"z":1}');

    const sources: SourceSpec[] = [
      { id: "a", name: "A", kind: "inline" },
      { id: "b", name: "B", kind: "inline" },
    ];
    const formulas: FormulaNode[] = [
      { id: "fa", name: "FA", inputs: ["a"], code: "x * 2" },
      { id: "fb", name: "FB", inputs: ["b"], code: "x + 1" },
    ];

    let evalCalls: string[] = [];
    const first = await Effect.runPromise(
      runArtifactDag({
        sources,
        formulas,
        loadSource: (s) => Effect.succeed([{ x: s.id === "a" ? 5 : 10 }]),
        evalFormula: (f, args) => {
          evalCalls.push(f.id);
          const x = Number(args[0]?.[0]?.x ?? 0);
          return Effect.succeed([{ out: f.id === "fa" ? x * 2 : x + 1 }]);
        },
      }),
    );
    expect(evalCalls.sort()).toEqual(["fa", "fb"]);
    expect(first.fa?.cached).toBe(false);

    // Second run with identical source outputs & formula code: zero evalFormula calls!
    evalCalls = [];
    const second = await Effect.runPromise(
      runArtifactDag({
        sources,
        formulas,
        previous: first,
        loadSource: (s) => Effect.succeed([{ x: s.id === "a" ? 5 : 10 }]),
        evalFormula: (f, args) => {
          evalCalls.push(f.id);
          const x = Number(args[0]?.[0]?.x ?? 0);
          return Effect.succeed([{ out: f.id === "fa" ? x * 2 : x + 1 }]);
        },
      }),
    );
    expect(evalCalls).toEqual([]);
    expect(second.a?.cached).toBe(true);
    expect(second.a?.durationMs).toBe(0);
    expect(second.fa?.cached).toBe(true);
    expect(second.fa?.durationMs).toBe(0);
    expect(second.fb?.cached).toBe(true);

    // Third run: source "a" changes -> only "a" and "fa" recompute; "b" and "fb" stay cached!
    evalCalls = [];
    const third = await Effect.runPromise(
      runArtifactDag({
        sources,
        formulas,
        previous: second,
        loadSource: (s) => Effect.succeed([{ x: s.id === "a" ? 9 : 10 }]),
        evalFormula: (f, args) => {
          evalCalls.push(f.id);
          const x = Number(args[0]?.[0]?.x ?? 0);
          return Effect.succeed([{ out: f.id === "fa" ? x * 2 : x + 1 }]);
        },
      }),
    );
    expect(evalCalls).toEqual(["fa"]);
    expect(third.a?.cached).toBe(false);
    expect(third.fa?.cached).toBe(false);
    expect(third.fa?.rows).toEqual([{ out: 18 }]);
    expect(third.b?.cached).toBe(true);
    expect(third.fb?.cached).toBe(true);
  });

  test("detects cycles cleanly with ArtifactDagCycleError", async () => {
    const formulas: FormulaNode[] = [
      { id: "f1", name: "F1", inputs: ["f2"], code: "1" },
      { id: "f2", name: "F2", inputs: ["f3"], code: "2" },
      { id: "f3", name: "F3", inputs: ["f1"], code: "3" },
    ];

    const exit = await Effect.runPromiseExit(
      runArtifactDag({
        sources: [],
        formulas,
        loadSource: () => Effect.succeed([]),
        evalFormula: () => Effect.succeed([]),
      }),
    );
    expect(Exit.isFailure(exit)).toBe(true);
    if (Exit.isFailure(exit)) {
      const reason = exit.cause.reasons[0];
      expect(reason?._tag).toBe("Fail");
      if (reason?._tag === "Fail") {
        expect(reason.error).toBeInstanceOf(ArtifactDagCycleError);
        expect(reason.error).toBeInstanceOf(Error);
        expect(reason.error.cycle.length).toBeGreaterThanOrEqual(2);
      }
    }
  });

  test("captures per-node source and formula errors without crashing healthy branches", async () => {
    class TestNodeError extends Schema.TaggedError<
      TestNodeError,
      { readonly brand: unique symbol }
    >()("TestNodeError", { detail: Schema.String }) {
      override get message(): string {
        return this.detail;
      }
    }

    const sources: SourceSpec[] = [
      { id: "good", name: "Good", kind: "inline" },
      { id: "bad", name: "Bad", kind: "http", url: "https://example.invalid" },
    ];
    const formulas: FormulaNode[] = [
      { id: "ok_branch", name: "OK", inputs: ["good"], code: "ok" },
      { id: "dep_on_bad", name: "Dep Bad", inputs: ["bad"], code: "dep" },
      { id: "bad_formula", name: "Bad Formula", inputs: ["good"], code: "throw" },
    ];

    const prov = await Effect.runPromise(
      runArtifactDag({
        sources,
        formulas,
        loadSource: (s) =>
          s.id === "bad"
            ? Effect.fail(new TestNodeError({ detail: "HTTP 503" }))
            : Effect.succeed([{ n: 42 }]),
        evalFormula: (f, args) =>
          f.id === "bad_formula"
            ? Effect.fail(new TestNodeError({ detail: "Syntax error" }))
            : Effect.succeed([{ doubled: Number(args[0]?.[0]?.n ?? 0) * 2 }]),
      }),
    );

    expect(prov.good?.error).toBeUndefined();
    expect(prov.ok_branch?.rows).toEqual([{ doubled: 84 }]);
    expect(prov.bad?.error).toBe("HTTP 503");
    expect(prov.dep_on_bad?.error).toContain("HTTP 503");
    expect(prov.bad_formula?.error).toBe("Syntax error");
  });
});

describe("charts", () => {
  const sampleRows = [
    { month: "Jan", revenue: 120, cost: 80, score: 15 },
    { month: "Feb", revenue: 165, cost: 92, score: 24 },
    { month: "Mar", revenue: 210, cost: 110, score: 30 },
  ];

  test("builds EvilCharts-styled ECharts 6 options using sunset default theme", () => {
    const sunsetDark = resolveThemeVars(DEFAULT_ARTIFACT_THEME, "dark");

    const area = buildAreaChartOption(
      { title: "Revenue", x: "month", y: ["revenue", "cost"] },
      sampleRows,
    );
    expect(area.color).toEqual([
      sunsetDark["--art-chart-1"],
      sunsetDark["--art-chart-2"],
      sunsetDark["--art-chart-3"],
      sunsetDark["--art-chart-4"],
      sunsetDark["--art-chart-5"],
    ]);
    const areaSeries = area.series as Array<Record<string, unknown>>;
    expect(areaSeries).toHaveLength(2);
    const firstAreaStyle = areaSeries[0]!.areaStyle as {
      color: { type: string; colorStops: Array<{ offset: number; color: string }> };
    };
    expect(firstAreaStyle.color.type).toBe("linear");
    expect(firstAreaStyle.color.colorStops[0]!.color).toContain("oklch(");
    const firstLineStyle = areaSeries[0]!.lineStyle as { shadowBlur: number; shadowColor: string };
    expect(firstLineStyle.shadowBlur).toBeGreaterThan(0);
    expect(firstLineStyle.shadowColor).toContain("oklch(");

    const bar = buildBarChartOption(
      { x: "month", y: "revenue", hatched: true },
      sampleRows,
    );
    const barSeries = bar.series as Array<{
      itemStyle: { borderRadius: number[]; decal?: Record<string, unknown> };
    }>;
    expect(barSeries[0]!.itemStyle.borderRadius).toEqual([8, 8, 0, 0]);
    expect(barSeries[0]!.itemStyle.decal).toBeDefined();

    const stacked = buildStackedBarOption(
      { x: "month", y: ["revenue", "cost"] },
      sampleRows,
    );
    const stackedSeries = stacked.series as Array<{
      stack: string;
      itemStyle: { borderRadius: number | number[] };
    }>;
    expect(stackedSeries[0]!.stack).toBe("total");
    expect(stackedSeries[0]!.itemStyle.borderRadius).toBe(0);
    expect(stackedSeries[1]!.itemStyle.borderRadius).toEqual([8, 8, 0, 0]);

    const line = buildLineChartOption({ x: "month", y: "revenue" }, sampleRows, DEFAULT_ARTIFACT_THEME, "light");
    const sunsetLight = resolveThemeVars(DEFAULT_ARTIFACT_THEME, "light");
    expect((line.color as string[])[0]).toBe(sunsetLight["--art-chart-1"]);

    const pie = buildPieChartOption({ x: "month", y: "revenue", donut: true }, sampleRows);
    const pieSeries = pie.series as Array<{ type: string; radius: string[]; data: unknown[] }>;
    expect(pieSeries[0]!.type).toBe("pie");
    expect(pieSeries[0]!.radius).toEqual(["48%", "76%"]);
    expect(pieSeries[0]!.data).toHaveLength(3);

    const radar = buildRadarChartOption({ x: "month", y: ["revenue", "cost"] }, sampleRows);
    expect((radar.radar as { indicator: unknown[] }).indicator).toHaveLength(3);

    const scatter = buildScatterChartOption(
      { x: "cost", y: "revenue", sizeField: "score", labelField: "month" },
      sampleRows,
    );
    const scatterSeries = scatter.series as Array<{ type: string; data: Array<{ value: number[]; name: string }> }>;
    expect(scatterSeries[0]!.type).toBe("scatter");
    expect(scatterSeries[0]!.data[0]!.value).toEqual([80, 120, 15]);
    expect(scatterSeries[0]!.data[0]!.name).toBe("Jan");
  });

  test("dispatches all ChartKinds through buildChartOption", () => {
    const specs: ChartSpec[] = [
      { kind: "line", x: "month", y: "revenue" },
      { kind: "area", x: "month", y: "revenue" },
      { kind: "bar", x: "month", y: "revenue" },
      { kind: "stacked-bar", x: "month", y: ["revenue", "cost"] },
      { kind: "pie", x: "month", y: "revenue" },
      { kind: "radar", x: "month", y: ["revenue", "cost"] },
      { kind: "scatter", x: "cost", y: "revenue" },
    ];
    for (const spec of specs) {
      const opt = buildChartOption(spec, sampleRows, DEFAULT_ARTIFACT_THEME);
      expect(Array.isArray(opt.series)).toBe(true);
    }
  });
});

describe("markdown", () => {
  test("compiles data-bound markdown and preserves non-matching braces and code blocks", () => {
    const provenance: ProvenanceMap = {
      kpis: {
        id: "kpis",
        name: "KPIs",
        kind: "formula",
        columns: ["region", "revenue", "growth", "updated"],
        rows: [
          { region: "North America", revenue: 1250000, growth: 0.145, updated: "2026-12-07" },
          { region: "Europe", revenue: 840500, growth: -0.032, updated: "2026-12-06" },
        ],
        rowCount: 2,
        hash: "h1",
        updatedAt: 1,
        durationMs: 2,
        cached: false,
      },
    };

    const md = [
      "# Executive Brief",
      "",
      "Top region is **{{kpis.region}}** with {{kpis.revenue | compact}} ({{kpis.growth | signedPercent}}) on {{kpis.updated | date}}.",
      "",
      "Second region: {{kpis[1].region}} earned {{kpis[1].revenue | currency}} ({{kpis[1].growth | +.1%}}).",
      "",
      "Untouched: {{unknown.field}}, {{not valid!}}, and inline `{{kpis.revenue}}`.",
      "",
      "```txt",
      "{{kpis.revenue | currency}}",
      "```",
    ].join("\n");

    const compiled = compileDataMarkdown(md, provenance);

    expect(compiled.bindings).toHaveLength(7);
    expect(compiled.bindings[0]).toEqual({
      source: "kpis",
      row: 0,
      col: "region",
      value: "North America",
      formatted: "North America",
    });
    expect(compiled.bindings[1]).toEqual({
      source: "kpis",
      row: 0,
      col: "revenue",
      format: "compact",
      value: 1250000,
      formatted: "1.25M",
    });
    expect(compiled.bindings[5]).toEqual({
      source: "kpis",
      row: 1,
      col: "revenue",
      format: "currency",
      value: 840500,
      formatted: "$840,500.00",
    });
    expect(compiled.bindings[6]).toEqual({
      source: "kpis",
      row: 1,
      col: "growth",
      format: "+.1%",
      value: -0.032,
      formatted: "\u22123.2%",
    });

    expect(compiled.html).toContain("<h1>Executive Brief</h1>");
    expect(compiled.html).toContain(
      '<strong><art-val data-art-source="kpis" data-art-row="0" data-art-col="region">North America</art-val></strong>',
    );
    expect(compiled.html).toContain(
      '<art-val data-art-source="kpis" data-art-row="0" data-art-col="revenue" data-art-format="compact">1.25M</art-val>',
    );
    expect(compiled.html).toContain(
      '<art-val data-art-source="kpis" data-art-row="1" data-art-col="revenue" data-art-format="currency">$840,500.00</art-val>',
    );
    expect(compiled.html).toContain("{{unknown.field}}");
    expect(compiled.html).toContain("{{not valid!}}");
    expect(compiled.html).toContain("<code>{{kpis.revenue}}</code>");
    expect(compiled.html).toContain('<pre><code class="language-txt">{{kpis.revenue | currency}}</code></pre>');
  });

  test("escapes HTML in markdown and data values to prevent injection", () => {
    const provenance: ProvenanceMap = {
      xss: {
        id: "xss",
        name: "XSS",
        kind: "source",
        columns: ["label"],
        rows: [{ label: '<img src=x onerror="alert(1)">' }],
        rowCount: 1,
        hash: "h2",
        updatedAt: 1,
        durationMs: 1,
        cached: false,
      },
    };
    const { html } = compileDataMarkdown("<script>alert(1)</script> {{xss.label}}", provenance);
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
  });
});
