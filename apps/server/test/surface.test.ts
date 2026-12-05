import { describe, expect, it } from "vitest";
import {
  applyDataPatches,
  describeSurfaceCatalog,
  formatSurfaceActionMessage,
  getPointer,
  graphicColorOn,
  parseStreamingSurface,
  resolveActionTarget,
  resolveBindable,
  resolveVizPalette,
  validateSurface,
} from "@tock/protocol/surface";
import { auditHtmlRender, findViewportHeightUnit, htmlRenderPrompt, validateHtmlRender } from "@tock/protocol/html-render";
import { wrapHtmlVisualDocument } from "../src/persistence/visuals.js";

describe("surface protocol", () => {
  it("validates a nested interactive surface with bindings and actions", () => {
    const res = validateSurface(
      [
        {
          type: "Stats",
          items: [
            { label: "Budget", value: { $bind: "/total" }, tone: "good" },
            { label: "Items", value: "3" },
          ],
        },
        {
          type: "Chart",
          title: "Latency",
          variant: "line",
          labels: ["10:00", "11:00"],
          series: [{ name: "p95", values: [90, 110] }],
          unit: "ms",
        },
        {
          id: "cfg",
          type: "Form",
          title: "Deploy settings",
          children: [
            { type: "TextField", label: "Branch", field: "deploy.branch", required: true },
            { type: "Toggle", label: "Dry run", field: "/deploy/dryRun" },
            { type: "Slider", label: "Replicas", field: "/deploy/replicas", min: 1, max: 10 },
          ],
          submit: { label: "Deploy", action: { event: "deploy_now" } },
        },
      ],
      { total: "$1,200", deploy: { branch: "main", dryRun: true, replicas: 2 } },
    );

    expect(res.ok).toBe(true);
    expect(res.problems).toEqual([]);
    expect(res.layout).toHaveLength(3);

    const target = resolveActionTarget(res.layout, "cfg#submit");
    expect(target?.action.event).toBe("deploy_now");
    expect(target?.allowedFields).toEqual(["/deploy/branch", "/deploy/dryRun", "/deploy/replicas"]);
  });

  it("rejects incomplete say actions and unknown components with actionable hints", () => {
    const res = validateSurface([
      { type: "Card", children: [] },
      { type: "Actions", items: [{ label: "Add", action: { say: "Add to list:" } }] },
    ]);
    expect(res.ok).toBe(false);
    expect(res.problems.some((p) => p.message.includes('Use "Section"'))).toBe(true);
    expect(res.problems.some((p) => p.message.includes("complete message"))).toBe(true);
  });

  it("applies JSON Pointer data patches and resolves bindings", () => {
    const patched = applyDataPatches({ a: { count: 1 } }, [
      { path: "/a/count", value: 42 },
      { path: "b.name", value: "Tock" },
    ]);
    expect(resolveBindable({ $bind: "/a/count" }, patched)).toBe(42);
    expect(resolveBindable({ $bind: "/b/name" }, patched)).toBe("Tock");
  });

  it("tolerates partial streaming surface arguments", () => {
    const partial = parseStreamingSurface({
      title: "Streaming card",
      layout: [
        { type: "Text", text: "Ready" },
        { type: "Stats" },
      ],
    });
    expect(partial.title).toBe("Streaming card");
    expect(partial.layout).toHaveLength(1);
  });

  it("generates compact catalog and html render prompts", () => {
    const catalog = describeSurfaceCatalog();
    expect(catalog).toContain("show_surface");
    expect(catalog).toContain("Breakdown");
    expect(catalog).toContain("Slider");
    const htmlPrompt = htmlRenderPrompt();
    expect(htmlPrompt).toContain("html_render");
    expect(htmlPrompt).toContain("html_preview");
    expect(htmlPrompt).toContain("window.rough");
  });
});

describe("html visual render", () => {
  it("validates title and html bounds", () => {
    expect(validateHtmlRender("", "<div/>")).toHaveLength(1);
    expect(validateHtmlRender("Plot", "")).toHaveLength(1);
    expect(validateHtmlRender("Plot", "<canvas id='c'></canvas>")).toEqual([]);
  });

  it("validates chart variants pie/donut/radar and named or custom hex palettes", () => {
    const res = validateSurface(
      [
        {
          type: "Chart",
          title: "Mix",
          variant: "donut",
          labels: ["Infra", "Models", "Storage"],
          series: [{ name: "Spend", values: [45, 40, 15] }],
          palette: "rose-pine",
        },
        {
          type: "Chart",
          title: "Scores",
          variant: "radar",
          labels: ["Speed", "Quality", "Cost"],
          series: [{ name: "v2", values: [90, 95, 80] }],
          palette: ["#eb6f92", "#31748f", "#f6c177"],
        },
        {
          type: "Breakdown",
          title: "Budget",
          items: [{ label: "GPU", value: 500 }],
          palette: { $bind: "/theme" },
        },
      ],
      { theme: "catppuccin" },
    );
    expect(res.ok).toBe(true);
    expect(res.problems).toEqual([]);

    const bad = validateSurface([
      {
        type: "Chart",
        variant: "pie",
        labels: ["A"],
        series: [{ name: "S", values: [1] }],
        palette: "not-a-theme" as unknown as "gruvbox",
      },
    ]);
    expect(bad.ok).toBe(false);
    expect(bad.problems.some((p) => p.path.endsWith("/palette"))).toBe(true);

    const lightRose = resolveVizPalette("rose-pine", "light", [], "#ffffff");
    expect(lightRose).toHaveLength(8);
    expect(graphicColorOn("#1a1a1a", "#0f0f0f")).not.toBe("#1a1a1a");
  });

  it("blocks prototype keys and preserves null values in JSON Pointer lookups", () => {
    const data = applyDataPatches({ keep: null }, [
      { path: "/__proto__/polluted", value: true },
      { path: "/constructor/prototype/polluted", value: true },
    ]);
    expect(getPointer(data, "/keep")).toBeNull();
    expect(getPointer(data, "/__proto__")).toBeUndefined();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("validates Diagram and Sketch surface nodes with Rough.js primitives", () => {
    const res = validateSurface([
      {
        type: "Diagram",
        title: "Request Flow",
        source: "flowchart LR\n  Client --> Worker --> DO",
        palette: "rose-pine",
        handDrawn: true,
      },
      {
        type: "Sketch",
        title: "Architecture Sketch",
        width: 640,
        height: 300,
        roughness: 1.5,
        palette: "gruvbox",
        elements: [
          { kind: "rect", x: 20, y: 60, w: 160, h: 80, stroke: 0, fill: 0, fillStyle: "hachure", label: "Browser" },
          { kind: "arrow", x1: 185, y1: 100, x2: 265, y2: 100, stroke: "muted", label: "WS" },
          { kind: "ellipse", x: 360, y: 100, w: 170, h: 84, stroke: 1, fill: 1, label: "Worker" },
          { kind: "text", x: 20, y: 24, text: "Edge Path", weight: "bold", color: "fg" },
        ],
      },
    ]);
    expect(res.ok).toBe(true);
    expect(res.problems).toEqual([]);
    expect(res.layout).toHaveLength(2);

    const badSketch = validateSurface([{ type: "Sketch", elements: [{ kind: "path", d: "javascript:alert(1)" }] }]);
    expect(badSketch.ok).toBe(false);
  });

  it("rejects viewport height units, root height:100%, and sandbox-breaking storage calls in auditHtmlRender", () => {
    expect(findViewportHeightUnit("<style>.x{height:100vh}</style>")).toBe("100vh");
    expect(findViewportHeightUnit('<style>.x::after{content:"100vh"}</style>')).toBeUndefined();
    const vhAudit = auditHtmlRender("<style>body{height:100dvh}</style><div>hi</div>");
    expect(vhAudit.ok).toBe(false);
    expect(vhAudit.problems.some((p) => p.includes("100dvh"))).toBe(true);

    const pctAudit = auditHtmlRender("<style>html, body { height: 100%; }</style><div>hi</div>");
    expect(pctAudit.ok).toBe(false);

    const storageAudit = auditHtmlRender("<div>hi</div><script>localStorage.setItem('a','b')</script>");
    expect(storageAudit.ok).toBe(false);
    expect(storageAudit.problems.some((p) => p.includes("localStorage"))).toBe(true);
  });

  it("wraps body fragments with pre-paint theme bootstrap, scroll containment, and conditional local rough.js", () => {
    const doc = wrapHtmlVisualDocument("Sim <1>", "<div id='app'></div>", { roughUrl: "https://tock.example/vendor/rough.js" });
    expect(doc).toContain("<!doctype html>");
    expect(doc).toContain("<title>Sim &lt;1&gt;</title>");
    expect(doc).toContain("tockHtml:1");
    expect(doc).toContain("tock-theme=");
    expect(doc).toContain("scrollIntoView");
    expect(doc).not.toContain("/vendor/rough.js");

    const roughDoc = wrapHtmlVisualDocument(
      "Sketch",
      "<svg id='s'></svg><script>const rs = rough.svg(document.getElementById('s'));</script>",
      { roughUrl: "https://tock.example/vendor/rough.js" },
    );
    expect(roughDoc).toContain('<script src="https://tock.example/vendor/rough.js"></script>');

    // Prose mentioning "rough." does not inject the script, and malicious roughUrl is rejected.
    const proseOnly = wrapHtmlVisualDocument("Note", "<p>We drew rough. lines</p>", {
      roughUrl: "https://tock.example/vendor/rough.js",
    });
    expect(proseOnly).not.toContain("/vendor/rough.js");

    const unsafeUrl = wrapHtmlVisualDocument(
      "Sketch",
      "<script>rough['svg'](el)</script>",
      { roughUrl: 'https://tock.example/x.js" onload="alert(1)' },
    );
    expect(unsafeUrl).not.toContain("onload=");
  });

  it("ignores <script>/<style> and localStorage inside JS strings/comments and rejects empty Sketch bindings", () => {
    const okStrings = auditHtmlRender(
      '<div id="a"></div><script>// localStorage is disabled\nconst t = "<script><style>"; el.textContent = "localStorage";</script>',
    );
    expect(okStrings.ok).toBe(true);

    const emptyBind = validateSurface([{ type: "Sketch", elements: { $bind: "" } }], { foo: 1 });
    expect(emptyBind.ok).toBe(false);

    const many = Array.from({ length: 85 }, (_, i) => ({ kind: "rect", x: i, y: 0, w: 10, h: 10 }));
    const truncated = validateSurface([{ type: "Sketch", elements: many }]);
    expect(truncated.ok).toBe(true);
    if (truncated.ok) {
      expect(truncated.warnings.some((w) => w.includes("truncated to 80"))).toBe(true);
    }
  });

  it("normalizes Sketch SVG aliases, rejects malformed elements, validates all 15 chart variants, and formats surface actions", () => {
    const aliased = validateSurface([
      {
        type: "Sketch",
        title: "Aliased",
        elements: [
          { kind: "rect", x: 10, y: 20, width: 140, height: 60, label: "Client" },
          { kind: "circle", cx: 220, cy: 50, r: 24, label: "Cache" },
          { kind: "arrow", from: [150, 50], to: [196, 50], label: "RPC" },
        ],
      },
      { type: "Chart", variant: "stacked-bar", labels: ["A", "B"], series: [{ name: "S1", values: [1, 2] }] },
      { type: "Chart", variant: "horizontal-bar", labels: ["A"], series: [{ name: "S1", values: [10] }] },
      { type: "Chart", variant: "stacked-area", labels: ["A", "B"], series: [{ name: "S1", values: [1, 2] }] },
      { type: "Chart", variant: "radial-bar", labels: ["A"], series: [{ name: "S1", values: [80] }] },
      { type: "Chart", variant: "scatter", labels: ["A", "B"], series: [{ name: "S1", values: [3, 9] }] },
      { type: "Chart", variant: "funnel", labels: ["Visit", "Signup"], series: [{ name: "Users", values: [100, 42] }] },
      { type: "Chart", variant: "gauge", labels: ["Cache Hit"], series: [{ name: "Hit", values: [94.2] }] },
      { type: "Chart", variant: "treemap", labels: ["JS", "CSS"], series: [{ name: "KB", values: [435, 36] }] },
    ]);
    expect(aliased.ok).toBe(true);

    const badSketch = validateSurface([
      { type: "Sketch", elements: [{ kind: "rect", x: 0, y: 0 }, { kind: "text", x: 10, y: 10, text: "Only text" }] },
    ]);
    expect(badSketch.ok).toBe(false);
    expect(formatSurfaceActionMessage('[surface-action] {"title":"Budget","event":"save_budget","values":{"/a":42}}')).toBe(
      "Budget · Save budget",
    );
  });

  it("validates dynamic interactive nodes (Tabs, Disclosure, Modal, visibleWhen, set/toggle/copy, hint, searchable)", () => {
    const res = validateSurface(
      [
        {
          id: "mode-bar",
          type: "Actions",
          items: [
            { label: "Pro", action: { set: "/mode", value: "pro" } },
            { label: "Toggle Advanced", action: { toggle: "/advanced" } },
            { label: "Copy CLI", action: { copy: "bun run deploy" } },
          ],
        },
        {
          type: "Stats",
          items: [{ label: "Latency", value: "14 ms", hint: "p50 across 312 PoPs" }],
        },
        {
          id: "tabs",
          type: "Tabs",
          defaultValue: "overview",
          items: [
            {
              value: "overview",
              label: "Overview",
              badge: "Live",
              children: [
                {
                  type: "Disclosure",
                  label: "Show raw trace",
                  children: [{ type: "Text", text: "trace-id-01" }],
                },
              ],
            },
            {
              value: "details",
              label: "Details",
              children: [
                {
                  type: "Modal",
                  triggerLabel: "Inspect config",
                  title: "Cluster Config",
                  children: [
                    {
                      id: "cfg-list",
                      type: "List",
                      searchable: true,
                      items: [{ label: "Deploy", action: { event: "deploy_cluster" } }],
                    },
                  ],
                },
              ],
            },
          ],
        },
        {
          type: "Table",
          searchable: true,
          columns: [{ label: "Service" }, { label: "Region" }],
          rows: [["Edge", "Global"]],
          visibleWhen: { path: "/mode", equals: "pro" },
        },
      ],
      { mode: "pro", advanced: false },
    );
    expect(res.ok).toBe(true);
    expect(res.problems).toEqual([]);
    const nestedAction = resolveActionTarget(res.layout, "cfg-list#0");
    expect(nestedAction?.action.event).toBe("deploy_cluster");
  });
});
