import { describe, expect, it } from "vitest";
import {
  applyDataPatches,
  describeSurfaceCatalog,
  parseStreamingSurface,
  resolveActionTarget,
  resolveBindable,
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

  it("wraps body fragments with the theme/resize bridge", () => {
    const doc = wrapHtmlVisualDocument("Sim <1>", "<div id='app'></div>");
    expect(doc).toContain("<!doctype html>");
    expect(doc).toContain("<title>Sim &lt;1&gt;</title>");
    expect(doc).toContain("tockHtml:1");
    expect(doc).toContain("<div id='app'></div>");
  });
});
