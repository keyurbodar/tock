import { describe, expect, it } from "vitest";
import {
  applyVisualSpecPatches,
  applyVisualStatePatches,
  describeVisualCatalog,
  parseInlineVisualBlock,
  validateVisualSpec,
  VISUAL_ACTION_NAMES,
  VISUAL_COMPONENT_NAMES,
  type VisualSpec,
} from "@kiko/protocol/visual";
import { createUiTools } from "../src/runtime/tools/ui.js";
import type { KikoToolsDeps } from "../src/runtime/tools/helpers.js";

describe("@kiko/protocol/visual catalog & backend tool cutover", () => {
  it("validates a live status + pipeline + chart VisualSpec and patches it in place", () => {
    const spec: VisualSpec = {
      root: "card",
      state: {
        status: "running",
        progress: 40,
        rps: 1420,
      },
      elements: {
        card: {
          type: "StatusCard",
          props: {
            status: { $state: "/status" },
            title: "Production Rollout",
            progress: { $state: "/progress" },
          },
          children: ["steps", "metric", "chart"],
        },
        steps: {
          type: "StepPipeline",
          props: {
            steps: [
              { label: "Build", status: "completed", duration: "3.1s" },
              { label: "Deploy", status: "running" },
            ],
          },
          children: [],
        },
        metric: {
          type: "AnimatedMetric",
          props: { label: "Throughput", value: { $state: "/rps" }, suffix: " req/s" },
          children: [],
        },
        chart: {
          type: "AreaChart",
          props: {
            title: "Traffic",
            data: [
              { t: "10:00", rps: 1100 },
              { t: "10:05", rps: 1420 },
            ],
            xKey: "t",
            series: [{ key: "rps", label: "Req/s" }],
          },
          children: [],
        },
      },
    };

    const checked = validateVisualSpec(spec);
    expect(checked.ok).toBe(true);

    const next = applyVisualStatePatches(spec, [
      { path: "/status", value: "success" },
      { path: "/progress", value: 100 },
      { path: "/rps", value: 4890 },
    ]);
    expect(next.state?.status).toBe("success");
    expect(next.state?.progress).toBe(100);
    expect(next.state?.rps).toBe(4890);

    const patched = applyVisualSpecPatches(next, [
      { op: "replace", path: "/elements/card/props/title", value: "Rollout Complete" },
    ]);
    expect(patched.elements.card?.props.title).toBe("Rollout Complete");
  });

  it("rejects invalid component names and props with actionable hints", () => {
    const res = validateVisualSpec({
      root: "root",
      elements: {
        root: { type: "Metric", props: { label: "RPS", value: 10 }, children: [] },
      },
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.problems[0]?.message).toContain('Did you mean "AnimatedMetric"');
    }

    const badProps = validateVisualSpec({
      root: "chart",
      elements: {
        chart: { type: "PieChart", props: { data: [] }, children: [] },
      },
    });
    expect(badProps.ok).toBe(false);
  });

  it("parses JSONL spec streams cleanly and generates concise catalog prompt", () => {
    const stream = [
      JSON.stringify({ op: "add", path: "/root", value: "b" }),
      JSON.stringify({
        op: "add",
        path: "/elements",
        value: { b: { type: "Badge", props: { label: "Live", tone: "success" }, children: [] } },
      }),
    ].join("\n");
    const parsed = parseInlineVisualBlock(stream);
    expect(parsed.spec?.root).toBe("b");

    const prompt = describeVisualCatalog();
    expect(prompt).toContain("show_visual");
    expect(prompt).toContain("update_visual");
    expect(prompt).not.toContain("html_render");
    expect(VISUAL_COMPONENT_NAMES.length).toBeGreaterThanOrEqual(55);
    expect(VISUAL_ACTION_NAMES).toEqual(["send_message", "open_artifact", "open_file", "set_state", "copy"]);
  });

  it("exposes show_visual and update_visual in createUiTools and removes html_render / html_preview", () => {
    const tools = createUiTools({} as KikoToolsDeps);
    const names = tools.map((t) => t.name);
    expect(names).toContain("show_visual");
    expect(names).toContain("update_visual");
    expect(names).toContain("show_surface");
    expect(names).toContain("update_surface");
    expect(names).not.toContain("html_render");
    expect(names).not.toContain("html_preview");
  });
});
