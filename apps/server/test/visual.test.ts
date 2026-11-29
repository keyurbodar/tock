import { describe, expect, it } from "vitest";
import { validateVisual, visualPrompt } from "@tock/protocol/visual/contract";
import { BRUSH, DITHER, FLOW, FUNNEL, LATENCY, MEALS } from "../src/core/demo-visuals.js";

describe("visual contract", () => {
  it("accepts the demo visuals as written", () => {
    for (const html of [BRUSH, DITHER, FLOW, FUNNEL, LATENCY, MEALS]) expect(validateVisual("A visual", html)).toEqual([]);
  });
  it("rejects loose colours, gradients, shadows and raw controls with a fix the model can follow", () => {
    const problems = validateVisual("Chart", '<svg><rect fill="#ff0000"/><rect style="fill:rgb(1,2,3)"/><path fill="red"/></svg><div style="background:linear-gradient(red,blue);box-shadow:0 0 4px"></div><button>Go</button><script>fetch("/x")</script>');
    expect(problems.some((p) => p.startsWith("Hex colours"))).toBe(true);
    expect(problems.some((p) => p.startsWith("rgb()"))).toBe(true);
    expect(problems.some((p) => p.startsWith("Named colours"))).toBe(true);
    expect(problems.some((p) => p.startsWith("Gradients"))).toBe(true);
    expect(problems.some((p) => p.startsWith("Shadows"))).toBe(true);
    expect(problems.some((p) => p.startsWith("Raw button"))).toBe(true);
    expect(problems.some((p) => p.startsWith("The frame has no network"))).toBe(true);
  });
  it("checks components: closing tags, required attributes and JSON in single quotes", () => {
    expect(validateVisual("T", "<app-slider name=\"n\" min=\"0\"></app-slider>")).toContain("<app-slider> needs a max attribute.");
    expect(validateVisual("T", "<app-tabs name=\"v\" options='[\"a\",'></app-tabs>")).toContain("<app-tabs> options is not valid JSON.");
    expect(validateVisual("T", "<app-legend items='[]'>")).toContain("Close every <app-legend> with </app-legend>.");
    expect(validateVisual("", "<svg></svg>")[0]).toMatch(/title/);
  });
  it("teaches the whole contract in one section", () => {
    const prompt = visualPrompt();
    for (const word of ["show_visual", "app-tabs", "app-legend", "var(--chart-1)", "visual.render", "data-series", "visual.dither"]) expect(prompt).toContain(word);
  });
});
