import { describe, expect, it } from "vitest";

import { claudeMcpToolName, mcpAppReferencesEqual, readMcpAppReference } from "./mcpApp";

const reference = {
  attachmentId: "att-1",
  server: "charts",
  tool: "render",
  resourceUri: "ui://charts/render",
};

describe("readMcpAppReference", () => {
  it("keeps only well-formed CSP origins and the permissions the app asks for", () => {
    expect(
      readMcpAppReference({
        ...reference,
        csp: {
          connectDomains: ["https://api.example.com", "javascript:alert(1)", 42, "https://example.com/path"],
          resourceDomains: ["https://*.cdn.example.com", "wss://live.example.com:8443"],
          frameDomains: ["*"],
          baseUriDomains: "https://example.com",
        },
        permissions: { camera: {}, microphone: true, clipboardWrite: {} },
        prefersBorder: false,
      }),
    ).toEqual({
      ...reference,
      csp: {
        connectDomains: ["https://api.example.com"],
        resourceDomains: ["https://*.cdn.example.com", "wss://live.example.com:8443"],
      },
      permissions: { camera: {}, clipboardWrite: {} },
      prefersBorder: false,
    });
  });

  it("leaves out a CSP or permissions block that grants nothing", () => {
    expect(
      readMcpAppReference({
        ...reference,
        csp: { connectDomains: [], frameDomains: ["ftp://files.example.com"] },
        permissions: { geolocation: "yes" },
      }),
    ).toStrictEqual(reference);
    expect(readMcpAppReference({ ...reference, csp: "https://example.com", permissions: null })).toStrictEqual(reference);
  });
});

describe("mcpAppReferencesEqual", () => {
  it("treats references to the same app resource as equal regardless of their policy", () => {
    expect(mcpAppReferencesEqual(reference, { ...reference, prefersBorder: true })).toBe(true);
    expect(mcpAppReferencesEqual(reference, { ...reference, resourceUri: "ui://charts/other" })).toBe(false);
  });
});

describe("claudeMcpToolName", () => {
  it("names a tool the way Claude Code does, replacing characters outside [a-zA-Z0-9_-]", () => {
    expect(claudeMcpToolName("my  server", "do.thing-2")).toBe("mcp__my__server__do_thing-2");
  });

  it("collapses and trims underscores in claude.ai connector names", () => {
    expect(claudeMcpToolName("claude.ai  Linear ", "list issues")).toBe("mcp__claude_ai_Linear__list_issues");
  });
});
