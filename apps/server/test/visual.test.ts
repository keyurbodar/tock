import { describe, expect, it } from "vitest";
import { validateVisual, visualPrompt } from "@tock/protocol/visual/contract";
import { BRUSH, DITHER, FLOW, FUNNEL, LATENCY, MEALS } from "../src/core/demo-visuals.js";

describe("visual contract", () => {
  it("accepts the demo visuals as written", () => {
    for (const html of [BRUSH, DITHER, FLOW, FUNNEL, LATENCY, MEALS]) expect(validateVisual("A visual", html)).toEqual([]);
  });
  it("leaves colour and libraries to the model", () => {
    const html = '<script src="https://cdn.jsdelivr.net/npm/d3@7"></script><svg><rect fill="#ff0000"/><path style="fill:rgb(1,2,3)"/></svg><div style="background:linear-gradient(red,blue);box-shadow:0 0 4px"></div><script>fetch("https://x.dev/d.json")</script>';
    expect(validateVisual("Chart", html)).toEqual([]);
  });
  it("still guards the chat: raw controls, page styling and whole documents", () => {
    const problems = validateVisual("Chart", "<!doctype html><html><body><button>Go</button><style>body { background: red }</style></body></html>");
    expect(problems.some((p) => p.startsWith("Raw button"))).toBe(true);
    expect(problems.some((p) => p.startsWith("Never style html or body"))).toBe(true);
    expect(problems.some((p) => p.startsWith("Write a body fragment"))).toBe(true);
  });
  it("checks components: closing tags, required attributes and JSON in single quotes", () => {
    expect(validateVisual("T", '<app-slider name="n" min="0"></app-slider>')).toContain("<app-slider> needs a max attribute.");
    expect(validateVisual("T", "<app-tabs name=\"v\" options='[\"a\",'></app-tabs>")).toContain("<app-tabs> options is not valid JSON.");
    expect(validateVisual("T", "<app-legend items='[]'>")).toContain("Close every <app-legend> with </app-legend>.");
    expect(validateVisual("", "<svg></svg>")[0]).toMatch(/title/);
  });
  it("teaches the whole contract in one section", () => {
    const prompt = visualPrompt();
    for (const word of ["show_visual", "app-tabs", "app-legend", "var(--chart-1)", "visual.render", "data-series", "visual.dither", "cdn.jsdelivr.net"]) expect(prompt).toContain(word);
  });
});
