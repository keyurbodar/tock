import { describe, expect, it } from "vitest";
import {
  compactDynamicToolOutput,
  htmlRenderFromToolItem,
  mcpAppFromToolItem,
  sentMessageFromToolItem,
  toolOutputImages,
  toolOutputIndicatesFailure,
} from "./toolOutput";

const app = {
  attachmentId: "att-1",
  server: "charts",
  tool: "render",
  resourceUri: "ui://charts/render",
};
const domains = (prefix: string) =>
  Array.from({ length: 32 }, (_, index) => `https://${prefix}${index}${"x".repeat(200)}.example.com`);

describe("compactDynamicToolOutput", () => {
  it("keeps the task id and failure a timeline reads from a result envelope", () => {
    expect(compactDynamicToolOutput({ structuredContent: { taskId: "task-7" } })).toEqual({ taskId: "task-7" });
    expect(compactDynamicToolOutput([{ type: "text", text: JSON.stringify({ taskId: "task-8" }) }])).toEqual({ taskId: "task-8" });
    expect(compactDynamicToolOutput({ isError: true, content: [{ type: "text", text: "boom" }] })).toEqual({ isError: true });
    expect(compactDynamicToolOutput({ taskId: "   " })).toBeUndefined();
    expect(compactDynamicToolOutput("not json")).toBeUndefined();
  });

  it("drops an app's content policy first, then the app, to keep the output small", () => {
    const csp = { connectDomains: domains("c"), resourceDomains: domains("r") };
    expect(compactDynamicToolOutput({ structuredContent: { t3McpApp: { ...app, csp } } })).toEqual({ t3McpApp: app });
    const small = { ...app, csp: { connectDomains: ["https://api.example.com"] } };
    expect(compactDynamicToolOutput({ structuredContent: { t3McpApp: small } })).toEqual({ t3McpApp: small });
    const sentMessage = "€".repeat(3_000);
    expect(compactDynamicToolOutput({ structuredContent: { t3McpApp: { ...app, csp }, sentMessage } })).toEqual({ sentMessage });
  });
});

describe("tool items a timeline draws as cards", () => {
  it("shows a send_to_user message as the agent's words, unless the call failed", () => {
    const output = { structuredContent: { sentMessage: "Deployed." } };
    expect(sentMessageFromToolItem({ toolName: "send_to_user", output })).toBe("Deployed.");
    expect(sentMessageFromToolItem({ toolName: "mcp__t3code__send_to_user", output })).toBe("Deployed.");
    expect(sentMessageFromToolItem({ toolName: "execute", output })).toBe("Deployed.");
    expect(sentMessageFromToolItem({ toolName: "html_render", output })).toBeUndefined();
    expect(sentMessageFromToolItem({ toolName: "send_to_user", output: { ...output, isError: true } })).toBeUndefined();
    expect(sentMessageFromToolItem({ toolName: "send_to_user", output: { structuredContent: { sentMessage: "x".repeat(4_001) } } })).toBeUndefined();
  });

  it("shows an html_render card from its reference", () => {
    const output = { structuredContent: { htmlRender: { attachmentId: "html-1", title: " Report ", height: 300 } } };
    expect(htmlRenderFromToolItem({ toolName: "t3code.html_render", output })).toMatchObject({ attachmentId: "html-1", title: "Report" });
    expect(htmlRenderFromToolItem({ toolName: "send_to_user", output })).toBeUndefined();
    expect(htmlRenderFromToolItem({ toolName: null, output })).toBeUndefined();
  });

  it("accepts an MCP app only from the tool it names", () => {
    const output = { structuredContent: { t3McpApp: app } };
    expect(mcpAppFromToolItem({ toolName: "charts.render", output })).toEqual(app);
    expect(mcpAppFromToolItem({ toolName: "mcp__charts__render", output })).toEqual(app);
    expect(mcpAppFromToolItem({ toolName: "other.render", output })).toBeUndefined();
  });
});

describe("toolOutputIndicatesFailure", () => {
  it.each([
    "bash: foo: command not found",
    "ENOENT: no such file or directory",
    "Process exited with exit code 2",
    "exit code: 127",
    "Cannot find path 'C:\\x' because it does not exist.",
    "The term 'foo' is not recognized as a name",
  ])("reads %j as a failure", (text) => {
    expect(toolOutputIndicatesFailure(text)).toBe(true);
  });

  it.each(["All 12 tests passed", "exit code 0", "Process exited with exit code 0"])("reads %j as success", (text) => {
    expect(toolOutputIndicatesFailure(text)).toBe(false);
  });
});

describe("toolOutputImages", () => {
  it("keeps raster images only, at most eight", () => {
    expect(
      toolOutputImages([
        { type: "image", mimeType: "IMAGE/PNG", data: "AAA" },
        { type: "image", mimeType: "image/svg+xml", data: "<svg/>" },
        { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "BBB" } },
        { type: "image", source: { type: "url", media_type: "image/jpeg" } },
        { type: "text", text: "hi" },
      ]),
    ).toEqual([
      { mimeType: "image/png", data: "AAA" },
      { mimeType: "image/jpeg", data: "BBB" },
    ]);
    const many = Array.from({ length: 10 }, () => ({ type: "image", mimeType: "image/gif" }));
    expect(toolOutputImages({ content: many })).toHaveLength(8);
  });
});
