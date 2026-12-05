import { describe, expect, it } from "vitest";
import {
  applyDataPatches,
  describeSurfaceCatalog,
  getPointer,
  graphicColorOn,
  parseStreamingSurface,
  resolveActionTarget,
  resolveBindable,
  resolveVizPalette,
  validateSurface,
} from "@tock/protocol/surface";
import { htmlRenderPrompt, validateHtmlRender } from "@tock/protocol/html-render";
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
    expect(htmlPrompt).toContain("render_html");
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

  it("wraps body fragments with pre-paint theme bootstrap, scroll containment, and resize bridge", () => {
    const doc = wrapHtmlVisualDocument("Sim <1>", "<div id='app'></div>");
    expect(doc).toContain("<!doctype html>");
    expect(doc).toContain("<title>Sim &lt;1&gt;</title>");
    expect(doc).toContain("tockHtml:1");
    expect(doc).toContain("tock-theme=");
    expect(doc).toContain("scrollIntoView");
    expect(doc).toContain("<div id='app'></div>");
  });
});
