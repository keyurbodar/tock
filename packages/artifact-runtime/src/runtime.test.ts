import { describe, expect, it } from "bun:test";
import {
  ARTIFACT_REFERENCE_SPECS,
  ARTIFACT_RUNTIME_CSS,
  ARTIFACT_RUNTIME_SCRIPT,
  DEFAULT_ECHARTS_CDN_URL,
  SUNSET_DARK_PALETTE,
  compileArtifactHtml,
  createHeadlessTableModel,
  createHostBridge,
  escapeJsonForHtmlScript,
  formatArtifactValue,
  getArtifactReferenceSpec,
  listArtifactReferenceSpecs,
  parseArtifactMessage,
  parseHostMessage,
  parsePageDataPayload,
  type ArtifactToHostMessage,
  type BridgeIframeTarget,
  type BridgeWindowTarget,
  type HostToArtifactMessage,
  type PageDataPayload,
} from "./index";

describe("bridge message parsing", () => {
  it("parses all valid HostToArtifactMessage variants", () => {
    expect(
      parseHostMessage({
        type: "artifact:theme",
        vars: { "--art-accent": "oklch(0.75 0.183 55.934)" },
        appearance: "dark",
        extraIgnored: 123,
      }),
    ).toEqual({
      type: "artifact:theme",
      vars: { "--art-accent": "oklch(0.75 0.183 55.934)" },
      appearance: "dark",
    });

    expect(
      parseHostMessage({
        type: "artifact:data",
        provenance: {
          sales: {
            columns: ["region", "revenue"],
            rows: [{ region: "APAC", revenue: 1200 }],
            updatedAt: 1700000000000,
          },
        },
      }),
    ).toEqual({
      type: "artifact:data",
      provenance: {
        sales: {
          columns: ["region", "revenue"],
          rows: [{ region: "APAC", revenue: 1200 }],
          updatedAt: 1700000000000,
        },
      },
    });

    expect(parseHostMessage({ type: "artifact:mode", mode: "inspect" })).toEqual({
      type: "artifact:mode",
      mode: "inspect",
    });

    expect(
      parseHostMessage({ type: "artifact:highlight", source: "sales", row: 0, col: "revenue" }),
    ).toEqual({
      type: "artifact:highlight",
      source: "sales",
      row: 0,
      col: "revenue",
    });

    expect(parseHostMessage({ type: "artifact:highlight" })).toEqual({
      type: "artifact:highlight",
    });
  });

  it("rejects malformed HostToArtifactMessage payloads", () => {
    expect(parseHostMessage(null)).toBeNull();
    expect(parseHostMessage("artifact:mode")).toBeNull();
    expect(parseHostMessage([])).toBeNull();
    expect(parseHostMessage({ type: "artifact:unknown" })).toBeNull();
    expect(parseHostMessage({ type: "artifact:mode", mode: "edit" })).toBeNull();
    expect(parseHostMessage({ type: "artifact:theme", vars: { "--a": 42 } })).toBeNull();
    expect(parseHostMessage({ type: "artifact:theme", vars: {}, appearance: "sepia" })).toBeNull();
    expect(
      parseHostMessage({
        type: "artifact:data",
        provenance: { bad: { columns: [1], rows: [] } },
      }),
    ).toBeNull();
    expect(
      parseHostMessage({
        type: "artifact:data",
        provenance: { bad: { columns: ["a"], rows: ["not-an-object"] } },
      }),
    ).toBeNull();
    expect(parseHostMessage({ type: "artifact:highlight", row: Number.NaN })).toBeNull();
  });

  it("parses all valid ArtifactToHostMessage variants", () => {
    expect(parseArtifactMessage({ type: "artifact:ready", height: 420 })).toEqual({
      type: "artifact:ready",
      height: 420,
    });

    expect(parseArtifactMessage({ type: "artifact:resize", height: 0 })).toEqual({
      type: "artifact:resize",
      height: 0,
    });

    expect(
      parseArtifactMessage({
        type: "artifact:inspect",
        source: "sales",
        row: 2,
        col: "revenue",
        value: 9400,
        formatted: "$9,400",
      }),
    ).toEqual({
      type: "artifact:inspect",
      source: "sales",
      row: 2,
      col: "revenue",
      value: 9400,
      formatted: "$9,400",
    });

    expect(
      parseArtifactMessage({
        type: "artifact:request-agent",
        title: "Q4 Sales",
        selectedText: "$9,400",
        request: "Break down APAC by country",
        draftPath: "/workspace/q4.html",
        referenceSpec: "dashboard.md",
        rawData: { row: 2 },
      }),
    ).toEqual({
      type: "artifact:request-agent",
      title: "Q4 Sales",
      selectedText: "$9,400",
      request: "Break down APAC by country",
      draftPath: "/workspace/q4.html",
      referenceSpec: "dashboard.md",
      rawData: { row: 2 },
    });
  });

  it("rejects malformed ArtifactToHostMessage payloads", () => {
    expect(parseArtifactMessage(undefined)).toBeNull();
    expect(parseArtifactMessage({ type: "artifact:ready", height: -10 })).toBeNull();
    expect(
      parseArtifactMessage({ type: "artifact:resize", height: Number.POSITIVE_INFINITY }),
    ).toBeNull();
    expect(
      parseArtifactMessage({ type: "artifact:inspect", source: "s", row: "0", col: "c" }),
    ).toBeNull();
    expect(
      parseArtifactMessage({ type: "artifact:request-agent", title: "T", selectedText: "x" }),
    ).toBeNull();
  });
});

describe("createHostBridge", () => {
  function createMockEnv() {
    const sent: Array<{ message: unknown; targetOrigin: string }> = [];
    const listeners = new Set<(event: MessageEvent) => void>();

    const contentWindow = {
      postMessage(message: unknown, targetOrigin: string) {
        sent.push({ message, targetOrigin });
      },
    };

    const iframe: BridgeIframeTarget = { contentWindow };
    const windowTarget: BridgeWindowTarget = {
      addEventListener(_type, listener) {
        listeners.add(listener);
      },
      removeEventListener(_type, listener) {
        listeners.delete(listener);
      },
    };

    const dispatch = (data: unknown, source: unknown = contentWindow, origin = "null") => {
      const event = { data, source, origin } as MessageEvent;
      for (const listener of listeners) listener(event);
    };

    return { sent, listeners, contentWindow, iframe, windowTarget, dispatch };
  }

  it("sends typed host messages and dispatches incoming artifact messages", () => {
    const env = createMockEnv();
    const received: ArtifactToHostMessage[] = [];
    const inspected: string[] = [];
    const requested: string[] = [];
    const heights: number[] = [];

    const bridge = createHostBridge(
      env.iframe,
      {
        onReady: (msg) => heights.push(msg.height),
        onResize: (msg) => heights.push(msg.height),
        onInspect: (msg) => inspected.push(`${msg.source}[${msg.row}].${msg.col}`),
        onRequestAgent: (msg) => requested.push(msg.request),
        onMessage: (msg) => received.push(msg),
      },
      { targetOrigin: "*", windowTarget: env.windowTarget },
    );

    expect(bridge.setTheme({ "--art-accent": "oklch(0.75 0.183 55.934)" }, "dark")).toBe(true);
    expect(bridge.setMode("inspect")).toBe(true);
    expect(bridge.highlight({ source: "sales", row: 1, col: "arr" })).toBe(true);
    expect(
      bridge.setData({
        sales: { columns: ["arr"], rows: [{ arr: 100 }] },
      }),
    ).toBe(true);

    expect(env.sent.map((entry) => (entry.message as HostToArtifactMessage).type)).toEqual([
      "artifact:theme",
      "artifact:mode",
      "artifact:highlight",
      "artifact:data",
    ]);

    env.dispatch({ type: "artifact:ready", height: 320 });
    env.dispatch({ type: "artifact:resize", height: 480 });
    env.dispatch({ type: "artifact:inspect", source: "sales", row: 1, col: "arr", value: 100 });
    env.dispatch({
      type: "artifact:request-agent",
      title: "Sales",
      selectedText: "100",
      request: "Drill down",
    });

    // Messages from a different iframe source or malformed payloads must be ignored.
    env.dispatch({ type: "artifact:resize", height: 999 }, {});
    env.dispatch({ type: "unknown:msg" });

    expect(heights).toEqual([320, 480]);
    expect(inspected).toEqual(["sales[1].arr"]);
    expect(requested).toEqual(["Drill down"]);
    expect(received).toHaveLength(4);

    bridge.destroy();
    expect(env.listeners.size).toBe(0);
    expect(bridge.setMode("view")).toBe(false);
  });

  it("enforces expectedOrigin when configured and handles null contentWindow", () => {
    const env = createMockEnv();
    const readyHeights: number[] = [];

    const bridge = createHostBridge(
      env.iframe,
      { onReady: (msg) => readyHeights.push(msg.height) },
      { expectedOrigin: "https://artifacts.tock.dev", windowTarget: env.windowTarget },
    );

    env.dispatch(
      { type: "artifact:ready", height: 200 },
      env.contentWindow,
      "https://evil.example",
    );
    env.dispatch(
      { type: "artifact:ready", height: 350 },
      env.contentWindow,
      "https://artifacts.tock.dev",
    );
    expect(readyHeights).toEqual([350]);
    bridge.destroy();

    const detached = createHostBridge(
      { contentWindow: null },
      {},
      { windowTarget: env.windowTarget },
    );
    expect(detached.setMode("view")).toBe(false);
    detached.destroy();
  });
});

describe("elements runtime, CSS, formatting, and headless table model", () => {
  it("exports valid sunset CSS tokens and syntactically valid browser runtime script", () => {
    for (const color of SUNSET_DARK_PALETTE) {
      expect(ARTIFACT_RUNTIME_CSS).toContain(color);
    }
    expect(ARTIFACT_RUNTIME_CSS).toContain('[data-art-mode="inspect"] [data-art-source]');
    expect(ARTIFACT_RUNTIME_CSS).toContain(".art-ask-tock");
    expect(ARTIFACT_RUNTIME_CSS).toContain("@layer art-base");

    // Verify the injected browser runtime parses cleanly as JavaScript.
    const compiled = new Function(ARTIFACT_RUNTIME_SCRIPT);
    expect(typeof compiled).toBe("function");
    expect(ARTIFACT_RUNTIME_SCRIPT).toContain("art-val");
    expect(ARTIFACT_RUNTIME_SCRIPT).toContain("art-kpi");
    expect(ARTIFACT_RUNTIME_SCRIPT).toContain("art-chart");
    expect(ARTIFACT_RUNTIME_SCRIPT).toContain("art-table");
    expect(ARTIFACT_RUNTIME_SCRIPT).toContain("window.tockArtifact");
  });

  it("executes ARTIFACT_RUNTIME_SCRIPT end-to-end against simulated browser globals", () => {
    const definedElements = new Map<string, unknown>();
    const cssVars = new Map<string, string>();
    const posted: unknown[] = [];
    const windowListeners = new Map<string, Array<(event: unknown) => void>>();
    const chartUpdates: unknown[] = [];

    const rootEl = {
      dataset: {} as Record<string, string>,
      style: {
        colorScheme: "",
        setProperty(key: string, val: string) {
          cssVars.set(key, val);
        },
      },
    };

    const mockDocument = {
      title: "Test Artifact",
      readyState: "complete",
      documentElement: rootEl,
      body: { scrollHeight: 420, offsetHeight: 420, appendChild() {} },
      addEventListener() {},
      querySelectorAll() {
        return [];
      },
      createElement() {
        return { dataset: {}, style: {}, addEventListener() {} };
      },
    };

    const mockParent = {
      postMessage(payload: unknown) {
        posted.push(payload);
      },
    };

    const mockWindow: Record<string, unknown> = {
      parent: mockParent,
      __TOCK_DATA__: {
        kpis: { columns: ["arr"], rows: [{ arr: 500 }] },
      },
      addEventListener(type: string, fn: (event: unknown) => void) {
        const list = windowListeners.get(type) ?? [];
        list.push(fn);
        windowListeners.set(type, list);
      },
      innerHeight: 800,
      innerWidth: 1200,
    };

    const mockCustomElements = {
      get(name: string) {
        return definedElements.get(name);
      },
      define(name: string, ctor: unknown) {
        definedElements.set(name, ctor);
      },
    };

    const mockGetComputedStyle = () => ({
      getPropertyValue(name: string) {
        return cssVars.get(name) ?? "";
      },
    });

    class MockHTMLElement {}

    const run = new Function(
      "window",
      "document",
      "customElements",
      "HTMLElement",
      "getComputedStyle",
      "ResizeObserver",
      "requestAnimationFrame",
      ARTIFACT_RUNTIME_SCRIPT,
    );

    run(
      mockWindow,
      mockDocument,
      mockCustomElements,
      MockHTMLElement,
      mockGetComputedStyle,
      undefined,
      (cb: () => void) => {
        cb();
        return 1;
      },
    );

    expect([...definedElements.keys()]).toEqual(["art-val", "art-kpi", "art-chart", "art-table"]);

    const api = mockWindow["tockArtifact"] as {
      requestAgent: (payload: Record<string, unknown>) => void;
      getData: (sourceId?: string) => unknown;
      setTheme: (vars: Record<string, string>, appearance?: string) => void;
      attachUrl: (fileId: string) => string;
      registerChart: (instance: { setOption: (opt: unknown) => void }) => () => void;
      onData: (fn: () => void) => () => void;
    };

    expect(api.getData("kpis")).toEqual({ columns: ["arr"], rows: [{ arr: 500 }] });
    expect(api.attachUrl("img 1.png")).toBe("/api/files/img%201.png");
    expect(api.attachUrl("/api/files/already")).toBe("/api/files/already");

    let dataUpdateCount = 0;
    api.onData(() => {
      dataUpdateCount += 1;
    });
    api.registerChart({
      setOption(opt: unknown) {
        chartUpdates.push(opt);
      },
    });

    const onMessage = windowListeners.get("message") ?? [];
    expect(onMessage.length).toBeGreaterThan(0);

    // Live theme swap updates :root CSS vars, appearance, and live ECharts instances.
    for (const listener of onMessage) {
      listener({
        data: {
          type: "artifact:theme",
          vars: { "--art-accent": "oklch(0.7 0.2 250)" },
          appearance: "light",
        },
      });
    }
    expect(cssVars.get("--art-accent")).toBe("oklch(0.7 0.2 250)");
    expect(rootEl.dataset["artAppearance"]).toBe("light");
    expect(chartUpdates.length).toBe(1);

    // Live data push updates __TOCK_DATA__ and notifies subscribers without reload.
    for (const listener of onMessage) {
      listener({
        data: {
          type: "artifact:data",
          provenance: {
            kpis: { columns: ["arr"], rows: [{ arr: 999 }] },
          },
        },
      });
    }
    expect(api.getData("kpis")).toEqual({ columns: ["arr"], rows: [{ arr: 999 }] });
    expect(dataUpdateCount).toBe(1);

    // Mode switching updates data-art-mode.
    for (const listener of onMessage) {
      listener({ data: { type: "artifact:mode", mode: "inspect" } });
    }
    expect(rootEl.dataset["artMode"]).toBe("inspect");

    // requestAgent posts structured artifact:request-agent message to parent.
    api.requestAgent({ selectedText: "$999", request: "Explain jump" });
    const agentMsg = posted.find(
      (m) =>
        typeof m === "object" &&
        m !== null &&
        (m as Record<string, unknown>)["type"] === "artifact:request-agent",
    );
    expect(agentMsg).toBeDefined();
    expect(parseArtifactMessage(agentMsg)).toEqual({
      type: "artifact:request-agent",
      title: "Test Artifact",
      selectedText: "$999",
      request: "Explain jump",
    });
  });

  it("formats values via @ui-sdk/web formatNumber", () => {
    expect(formatArtifactValue(1250.5, "currency:USD", { locale: "en-US" })).toBe("$1,250.50");
    expect(formatArtifactValue(0.425, "percent", { locale: "en-US" })).toBe("42.5%");
    expect(formatArtifactValue(15400, "compact", { locale: "en-US" })).toBe("15.4K");
    expect(formatArtifactValue(99.8, "integer", { locale: "en-US" })).toBe("100");
    expect(formatArtifactValue(3.1, "decimal:3", { locale: "en-US" })).toBe("3.100");
    expect(formatArtifactValue(null)).toBe("—");
    expect(formatArtifactValue(undefined, undefined, { fallback: "N/A" })).toBe("N/A");
  });

  it("sorts and filters provenance grids with @tanstack/table-core", () => {
    const rows = [
      { region: "EMEA", rep: "Ada", revenue: 4200, deals: 12 },
      { region: "APAC", rep: "Kenji", revenue: 9100, deals: 25 },
      { region: "AMER", rep: "Maya", revenue: 6400, deals: 18 },
      { region: "APAC", rep: "Lin", revenue: 3100, deals: 9 },
    ];

    const model = createHeadlessTableModel(
      ["region", "rep", "revenue", { id: "deals", header: "Closed Deals" }],
      rows,
      { sorting: [{ id: "revenue", desc: true }] },
    );

    expect(model.totalRows).toBe(4);
    expect(model.columns[3]).toEqual({ id: "deals", header: "Closed Deals" });

    // Descending revenue sort preserves original source row index for provenance.
    expect(model.getVisibleData().map((r) => ({ rep: r.values["rep"], index: r.index }))).toEqual([
      { rep: "Kenji", index: 1 },
      { rep: "Maya", index: 2 },
      { rep: "Ada", index: 0 },
      { rep: "Lin", index: 3 },
    ]);

    // Global filter narrows rows (case-insensitive) while preserving sort order.
    model.setGlobalFilter("apac");
    expect(model.getVisibleData().map((r) => r.values["rep"])).toEqual(["Kenji", "Lin"]);

    // Numeric substring match works via globalFilter as well.
    model.setGlobalFilter("640");
    expect(model.getVisibleData().map((r) => r.values["rep"])).toEqual(["Maya"]);

    // Column filter + ascending sort.
    model.setGlobalFilter("");
    model.setColumnFilters([{ id: "region", value: "APAC" }]);
    model.setSorting([{ id: "deals", desc: false }]);
    expect(
      model.getVisibleData().map((r) => ({ rep: r.values["rep"], deals: r.values["deals"] })),
    ).toEqual([
      { rep: "Lin", deals: 9 },
      { rep: "Kenji", deals: 25 },
    ]);
  });
});

describe("standalone HTML compiler & XSS/script escaping", () => {
  it("compiles a complete standalone HTML5 document preserving custom HTML, SVG, Canvas, and attachments", () => {
    const html = compileArtifactHtml({
      title: 'Q4 <Revenue> & "Forecast"',
      kind: "data",
      appearance: "dark",
      includeEchartsCdn: true,
      themeCss: ":root { --art-accent: oklch(0.8 0.15 50); }",
      customCss: ".hero { transition: transform 180ms ease; }",
      customScript: "window.__customRan = true;",
      provenance: {
        kpis: { columns: ["arr"], rows: [{ arr: 420000 }] },
      },
      bodyHtml: `
        <section class="hero">
          <art-kpi label="ARR" source="kpis" col="arr" format="currency:USD"></art-kpi>
          <svg viewBox="0 0 100 20"><rect width="100" height="20" /></svg>
          <canvas id="sim" width="200" height="100"></canvas>
          <img src="/api/files/chart-img-123" alt="Attachment" />
        </section>
      `,
    });

    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html).toContain('data-art-kind="data"');
    expect(html).toContain('data-art-appearance="dark"');
    expect(html).toContain("<title>Q4 &lt;Revenue&gt; &amp; &quot;Forecast&quot;</title>");
    expect(html).toContain(`<script src="${DEFAULT_ECHARTS_CDN_URL}"></script>`);
    expect(html).toContain("<style data-art-runtime>");
    expect(html).toContain("<style data-art-theme>");
    expect(html).toContain("<style data-art-custom>");
    expect(html).toContain('<img src="/api/files/chart-img-123" alt="Attachment" />');
    expect(html).toContain('<canvas id="sim" width="200" height="100"></canvas>');
    expect(html).toContain('<svg viewBox="0 0 100 20">');
    expect(html).toContain("window.__customRan = true;");
  });

  it("safely escapes </script>, HTML comments, and line separators in provenance JSON and inline blocks", () => {
    const malicious = {
      xss: {
        columns: ["note"],
        rows: [
          {
            note: "</script><script>alert('xss')</script><!-- comment -->\u2028\u2029&<>",
          },
        ],
      },
    };

    const escaped = escapeJsonForHtmlScript(malicious);
    expect(escaped).not.toContain("</script>");
    expect(escaped).not.toContain("<script>");
    expect(escaped).not.toContain("<!--");
    expect(escaped).not.toContain("\u2028");
    expect(escaped).not.toContain("\u2029");

    // Evaluating the escaped JSON inside JS reproduces the exact original data.
    const parsed = JSON.parse(escaped) as typeof malicious;
    expect(parsed).toEqual(malicious);

    const html = compileArtifactHtml({
      title: "</title><script>alert(1)</script>",
      kind: "page",
      provenance: malicious,
      themeCss: "body { color: red; }</style><script>alert(2)</script>",
      customScript: 'const s = "</script><script>alert(3)</script>";',
      bodyHtml: "<main>Safe body</main>",
      includeEchartsCdn: false,
    });

    // Extract the data script block and confirm no premature </script> closure exists inside it.
    const dataBlockMatch = /<script data-art-data>([\s\S]*?)<\/script>/.exec(html);
    expect(dataBlockMatch).not.toBeNull();
    expect(dataBlockMatch![1]).not.toContain("</script>");
    expect(dataBlockMatch![1]).not.toContain("<script>");

    // Theme style cannot break out of <style data-art-theme>.
    const themeBlockMatch = /<style data-art-theme>([\s\S]*?)<\/style>/.exec(html);
    expect(themeBlockMatch).not.toBeNull();
    expect(themeBlockMatch![1]).toContain("<\\/style");

    // Title is escaped.
    expect(html).toContain("<title>&lt;/title&gt;&lt;script&gt;alert(1)&lt;/script&gt;</title>");
    expect(html).not.toContain(DEFAULT_ECHARTS_CDN_URL);
  });
});

describe("agent reference specs", () => {
  it("lists all seven required specs and resolves lookups cleanly", () => {
    const names = listArtifactReferenceSpecs();
    expect(names).toEqual([
      "design-system.md",
      "dashboard.md",
      "scrollyteller.md",
      "visual-short.md",
      "visual-analysis.md",
      "markdown-report.md",
      "web-page.md",
    ]);

    for (const name of names) {
      const content = getArtifactReferenceSpec(name);
      expect(content).not.toBeNull();
      expect(content).toBe(ARTIFACT_REFERENCE_SPECS[name as keyof typeof ARTIFACT_REFERENCE_SPECS]);
      // Lookup without extension also resolves.
      expect(getArtifactReferenceSpec(name.replace(/\.md$/, ""))).toBe(content);
    }

    expect(getArtifactReferenceSpec("  ./Design-System.md  ")).toBe(
      ARTIFACT_REFERENCE_SPECS["design-system.md"],
    );
    expect(getArtifactReferenceSpec("")).toBeNull();
    expect(getArtifactReferenceSpec("nonexistent.md")).toBeNull();
  });

  it("includes expected guidance in each reference spec", () => {
    expect(getArtifactReferenceSpec("design-system.md")).toContain("oklch(0.75 0.183 55.934)");
    expect(getArtifactReferenceSpec("design-system.md")).toContain("bklit");
    expect(getArtifactReferenceSpec("dashboard.md")).toContain("<art-kpi");
    expect(getArtifactReferenceSpec("dashboard.md")).toContain("d3");
    expect(getArtifactReferenceSpec("scrollyteller.md")).toContain("position: sticky");
    expect(getArtifactReferenceSpec("visual-short.md")).toContain("<art-kpi>");
    expect(getArtifactReferenceSpec("visual-analysis.md")).toContain("<art-table");
    expect(getArtifactReferenceSpec("markdown-report.md")).toContain("{{source.field | format}}");
    expect(getArtifactReferenceSpec("web-page.md")).toContain("window.tockArtifact.requestAgent");
    expect(getArtifactReferenceSpec("web-page.md")).toContain("/api/files/:id");
  });
});

describe("PageDataPayload validation, selector generation, and Ask Tock roundtrip", () => {
  it("validates well-formed and malformed PageDataPayload objects", () => {
    const valid: PageDataPayload = {
      artifactId: "art_123",
      slug: "hub-block-x-pulse",
      title: "Hub Block X Pulse",
      kind: "dashboard",
      version: 3,
      writeTo: "artifacts/hub-block-x-pulse/index.html",
      selectionKind: "text",
      selector: "#hero > p.lead",
      text: "$42,800 ARR",
      sources: ["revenue_q4", "kpis"],
      pageContext: {
        mode: "view",
        dirty: false,
        scrollPosition: "middle",
        designSystem: "sunset-dark",
        warnings: 0,
        failures: 1,
      },
    };

    expect(parsePageDataPayload(valid)).toEqual(valid);

    const parsedMsg = parseArtifactMessage({
      type: "artifact:request-agent",
      title: valid.title,
      selectedText: valid.text,
      request: "Analyze this metric",
      prompt: "Analyze this metric",
      context: "Q4 Pulse",
      selection: valid.text,
      pageData: valid,
    });
    expect(parsedMsg).toEqual({
      type: "artifact:request-agent",
      title: "Hub Block X Pulse",
      selectedText: "$42,800 ARR",
      request: "Analyze this metric",
      prompt: "Analyze this metric",
      context: "Q4 Pulse",
      selection: "$42,800 ARR",
      pageData: valid,
    });

    // Rejects malformed PageDataPayload values.
    expect(parsePageDataPayload(null)).toBeNull();
    expect(parsePageDataPayload({ title: "T", kind: "page", selectionKind: "invalid" })).toBeNull();
    expect(
      parsePageDataPayload({ title: "T", kind: "page", selectionKind: "text", sources: [123] }),
    ).toBeNull();
    expect(
      parsePageDataPayload({
        title: "T",
        kind: "page",
        selectionKind: "element",
        pageContext: {
          mode: "select",
          dirty: false,
          scrollPosition: "nowhere",
          warnings: 0,
          failures: 0,
        },
      }),
    ).toBeNull();
    expect(
      parsePageDataPayload({
        title: "T",
        kind: "page",
        selectionKind: "provenance",
        pageContext: {
          mode: "inspect",
          dirty: true,
          scrollPosition: "top",
          warnings: -1,
          failures: 0,
        },
      }),
    ).toBeNull();
    expect(
      parseArtifactMessage({
        type: "artifact:request-agent",
        title: "T",
        selectedText: "x",
        request: "y",
        pageData: { title: "T", kind: "page", selectionKind: "bogus" },
      }),
    ).toBeNull();
  });

  it("computes robust CSS selectors and completes always-on text + element picker roundtrips", () => {
    const posted: unknown[] = [];
    const docListeners = new Map<string, Array<(event: unknown) => void>>();
    const winListeners = new Map<string, Array<(event: unknown) => void>>();
    const rootClasses = new Set<string>();

    interface MockNode {
      nodeType: number;
      tagName: string;
      id: string;
      className: string;
      classList: Set<string>;
      attrs: Record<string, string>;
      dataset: Record<string, string>;
      style: Record<string, string>;
      children: MockNode[];
      parentElement: MockNode | null;
      textContent: string;
      innerText?: string;
      innerHTML?: string;
      type?: string;
      listeners: Map<string, Array<(event: unknown) => void>>;
      getAttribute: (name: string) => string | null;
      setAttribute: (name: string, val: string) => void;
      removeAttribute: (name: string) => void;
      appendChild: (child: MockNode) => MockNode;
      addEventListener: (type: string, fn: (event: unknown) => void) => void;
      closest: (selector: string) => MockNode | null;
      querySelectorAll: (selector: string) => MockNode[];
      getBoundingClientRect: () => {
        top: number;
        left: number;
        width: number;
        height: number;
        right: number;
        bottom: number;
      };
    }

    function createMockNode(
      tagName: string,
      opts: {
        id?: string;
        className?: string;
        attrs?: Record<string, string>;
        textContent?: string;
      } = {},
    ): MockNode {
      const attrs: Record<string, string> = { ...opts.attrs };
      const listeners = new Map<string, Array<(event: unknown) => void>>();
      const node: MockNode = {
        nodeType: 1,
        tagName: tagName.toUpperCase(),
        id: opts.id ?? "",
        className: opts.className ?? "",
        classList: new Set((opts.className ?? "").split(/\s+/).filter(Boolean)),
        attrs,
        dataset: {},
        style: {},
        children: [],
        parentElement: null,
        textContent: opts.textContent ?? "",
        listeners,
        getAttribute(name: string) {
          return name in attrs ? attrs[name]! : null;
        },
        setAttribute(name: string, val: string) {
          attrs[name] = val;
        },
        removeAttribute(name: string) {
          delete attrs[name];
        },
        appendChild(child: MockNode) {
          child.parentElement = node;
          node.children.push(child);
          return child;
        },
        addEventListener(type: string, fn: (event: unknown) => void) {
          const list = listeners.get(type) ?? [];
          list.push(fn);
          listeners.set(type, list);
        },
        closest(selector: string) {
          let cur: MockNode | null = node;
          while (cur) {
            if (selector === "[data-art-source]" && cur.getAttribute("data-art-source")) {
              return cur;
            }
            if (
              selector.includes(".art-ask-tock") &&
              (cur.className.includes("art-ask-tock") ||
                cur.className.includes("art-picker-bar") ||
                cur.className.includes("art-hover-overlay") ||
                cur.className.includes("art-pinned-overlay") ||
                cur.className.includes("art-hover-badge"))
            ) {
              return cur;
            }
            cur = cur.parentElement;
          }
          return null;
        },
        querySelectorAll(selector: string) {
          const matches: MockNode[] = [];
          const walk = (n: MockNode) => {
            for (const child of n.children) {
              if (selector === "[data-art-source]" && child.getAttribute("data-art-source")) {
                matches.push(child);
              } else if (selector === ".art-picker-btn" && child.className.includes("art-picker-btn")) {
                matches.push(child);
              }
              walk(child);
            }
          };
          walk(node);
          return matches;
        },
        getBoundingClientRect() {
          return { top: 120, left: 60, width: 200, height: 32, right: 260, bottom: 152 };
        },
      };
      return node;
    }

    const body = createMockNode("body");
    const rootEl = {
      nodeType: 1,
      tagName: "HTML",
      dataset: { artMode: "view", artKind: "dashboard" } as Record<string, string>,
      style: { colorScheme: "", setProperty() {} },
      classList: {
        toggle(cls: string, force?: boolean) {
          const next = force !== undefined ? force : !rootClasses.has(cls);
          if (next) rootClasses.add(cls);
          else rootClasses.delete(cls);
          return next;
        },
      },
      scrollHeight: 1600,
      scrollTop: 400,
    };

    const createdNodes: MockNode[] = [];
    const mockDocument = {
      title: "Fallback Title",
      readyState: "complete",
      documentElement: rootEl,
      body: Object.assign(body, { scrollHeight: 1600, offsetHeight: 1600 }),
      addEventListener(type: string, fn: (event: unknown) => void) {
        const list = docListeners.get(type) ?? [];
        list.push(fn);
        docListeners.set(type, list);
      },
      querySelectorAll() {
        return [];
      },
      createElement(tag: string) {
        const el = createMockNode(tag);
        createdNodes.push(el);
        return el;
      },
    };

    let activeSelection: {
      isCollapsed: boolean;
      rangeCount: number;
      anchorNode: MockNode;
      toString: () => string;
      getRangeAt: (i: number) => {
        commonAncestorContainer: MockNode;
        getBoundingClientRect: () => {
          top: number;
          left: number;
          width: number;
          height: number;
          right: number;
          bottom: number;
        };
      };
    } | null = null;

    const mockWindow: Record<string, unknown> = {
      parent: {
        postMessage(payload: unknown) {
          posted.push(payload);
        },
      },
      __TOCK_ARTIFACT__: {
        id: "art_hub_1",
        slug: "hub-block-x-pulse",
        title: "Hub Block X Pulse",
        kind: "dashboard",
        version: 2,
        writeTo: "artifacts/hub-block-x-pulse/index.html",
        theme: { palette: "sunset-dark" },
      },
      __TOCK_DATA__: {
        kpis: { columns: ["arr"], rows: [{ arr: 42800 }] },
      },
      addEventListener(type: string, fn: (event: unknown) => void) {
        const list = winListeners.get(type) ?? [];
        list.push(fn);
        winListeners.set(type, list);
      },
      getSelection: () => activeSelection,
      scrollY: 400,
      innerHeight: 800,
      innerWidth: 1200,
    };

    const defined = new Map<string, unknown>();
    const run = new Function(
      "window",
      "document",
      "customElements",
      "HTMLElement",
      "getComputedStyle",
      "ResizeObserver",
      "requestAnimationFrame",
      ARTIFACT_RUNTIME_SCRIPT,
    );
    run(
      mockWindow,
      mockDocument,
      { get: (n: string) => defined.get(n), define: (n: string, c: unknown) => defined.set(n, c) },
      class {},
      () => ({ getPropertyValue: () => "" }),
      undefined,
      (cb: () => void) => {
        cb();
        return 1;
      },
    );

    const api = mockWindow["tockArtifact"] as {
      computeSelector: (el: unknown) => string;
      setMode: (mode: string) => void;
      togglePauseAnimations: () => boolean;
    };

    // Build mock DOM tree to verify selector priorities (#id, [data-art-source], tag+class/nth-of-type).
    const heroSection = createMockNode("section", { id: "hero-panel" });
    const card1 = createMockNode("div", { className: "metric-card" });
    const card2 = createMockNode("div", { className: "metric-card" });
    const paragraph = createMockNode("p", { textContent: "Revenue grew 24% QoQ" });
    const kpiVal = createMockNode("art-val", {
      attrs: { "data-art-source": "kpis", "data-art-row": "0", "data-art-col": "arr" },
      textContent: "$42,800",
    });
    body.appendChild(heroSection);
    heroSection.appendChild(card1);
    heroSection.appendChild(card2);
    card2.appendChild(paragraph);
    card2.appendChild(kpiVal);

    expect(api.computeSelector(heroSection)).toBe("#hero-panel");
    expect(api.computeSelector(kpiVal)).toBe(
      'art-val[data-art-source="kpis"][data-art-col="arr"][data-art-row="0"]',
    );
    expect(api.computeSelector(paragraph)).toBe("#hero-panel > div.metric-card > p");

    // 1) Always-on text selection works even in "view" mode.
    activeSelection = {
      isCollapsed: false,
      rangeCount: 1,
      anchorNode: paragraph,
      toString: () => "Revenue grew 24% QoQ",
      getRangeAt: () => ({
        commonAncestorContainer: paragraph,
        getBoundingClientRect: () => ({
          top: 200,
          left: 100,
          width: 140,
          height: 20,
          right: 240,
          bottom: 220,
        }),
      }),
    };
    for (const fn of docListeners.get("mouseup") ?? []) fn({});

    const askBtn = createdNodes.find((n) => n.className === "art-ask-tock");
    expect(askBtn).toBeDefined();
    expect(askBtn!.dataset["visible"]).toBe("true");

    // Click Ask Tock button -> emits artifact:request-agent with structured PageDataPayload.
    for (const fn of askBtn!.listeners.get("click") ?? []) fn({ stopPropagation() {} });
    const textMsg = posted.find(
      (m) =>
        typeof m === "object" &&
        m !== null &&
        (m as Record<string, unknown>)["type"] === "artifact:request-agent",
    );
    const parsedTextMsg = parseArtifactMessage(textMsg);
    expect(parsedTextMsg).not.toBeNull();
    expect(parsedTextMsg?.type).toBe("artifact:request-agent");
    if (parsedTextMsg?.type === "artifact:request-agent") {
      expect(parsedTextMsg.pageData).toEqual({
        artifactId: "art_hub_1",
        slug: "hub-block-x-pulse",
        title: "Hub Block X Pulse",
        kind: "dashboard",
        version: 2,
        writeTo: "artifacts/hub-block-x-pulse/index.html",
        selectionKind: "text",
        selector: "#hero-panel > div.metric-card > p",
        text: "Revenue grew 24% QoQ",
        visible: true,
        childCount: 0,
        box: { w: 200, h: 32 },
        pageContext: {
          mode: "view",
          dirty: false,
          scrollPosition: "middle",
          designSystem: "sunset-dark",
          warnings: 0,
          failures: 0,
        },
      });
    }

    // 2) Element Picker mode pins a [data-art-source] element, emits artifact:inspect AND Ask Tock sends selectionKind: "element".
    activeSelection = null;
    posted.length = 0;
    api.setMode("select");
    expect(rootEl.dataset["artMode"]).toBe("select");

    // Pause-animations toggle adds/removes .art-animations-paused on <html>.
    expect(api.togglePauseAnimations()).toBe(true);
    expect(rootClasses.has("art-animations-paused")).toBe(true);
    expect(api.togglePauseAnimations()).toBe(false);
    expect(rootClasses.has("art-animations-paused")).toBe(false);

    for (const fn of docListeners.get("click") ?? []) {
      fn({ target: kpiVal, preventDefault() {}, stopPropagation() {} });
    }
    const inspectMsg = posted.find(
      (m) =>
        typeof m === "object" &&
        m !== null &&
        (m as Record<string, unknown>)["type"] === "artifact:inspect",
    );
    expect(parseArtifactMessage(inspectMsg)).toEqual({
      type: "artifact:inspect",
      source: "kpis",
      row: 0,
      col: "arr",
      value: 42800,
      formatted: "$42,800",
    });

    for (const fn of askBtn!.listeners.get("click") ?? []) fn({ stopPropagation() {} });
    const elementMsg = posted.find(
      (m) =>
        typeof m === "object" &&
        m !== null &&
        (m as Record<string, unknown>)["type"] === "artifact:request-agent",
    );
    const parsedElementMsg = parseArtifactMessage(elementMsg);
    expect(parsedElementMsg?.type).toBe("artifact:request-agent");
    if (parsedElementMsg?.type === "artifact:request-agent") {
      expect(parsedElementMsg.pageData?.selectionKind).toBe("element");
      expect(parsedElementMsg.pageData?.sources).toEqual(["kpis"]);
      expect(parsedElementMsg.pageData?.selector).toBe(
        'art-val[data-art-source="kpis"][data-art-col="arr"][data-art-row="0"]',
      );
      expect(parsedElementMsg.pageData?.pageContext?.mode).toBe("select");
    }
  });
});
