import { describe, expect, it } from "vitest";
import { isComposioEndpoint, parseComposioManageResult } from "../src/mcp/composio-parse.js";

const text = (body: string) => ({ content: [{ type: "text", text: body }] });

describe("reading Composio's answers", () => {
  it("recognises only Composio's connect host as a Composio MCP endpoint", () => {
    expect([
      isComposioEndpoint("https://connect.composio.dev/mcp?toolkits=gmail"),
      isComposioEndpoint("https://example.com/mcp"),
      isComposioEndpoint("not a url"),
    ]).toEqual([true, false, false]);
  });

  it("finds the sign-in link in a prose answer, and is not connected until it is used", () => {
    const result = parseComposioManageResult(
      text("To use Gmail, open https://connect.composio.dev/link/lk_8f2 and approve access."),
      "gmail",
    );
    expect(result).toMatchObject({ recognized: true, connected: false, redirectUrl: "https://connect.composio.dev/link/lk_8f2" });
  });

  it("treats a prose answer that says the toolkit is already connected as connected", () => {
    expect(parseComposioManageResult(text("Gmail is already connected for this user."), "gmail")).toMatchObject({
      recognized: true,
      connected: true,
    });
    expect(parseComposioManageResult(text("Gmail does not have an active connection."), "gmail").connected).toBe(false);
  });

  it("lists only the toolkit's live accounts, labelled by their email", () => {
    const result = parseComposioManageResult(
      {
        results: [
          {
            toolkit: "gmail",
            status: "ACTIVE",
            accounts: [
              { id: "ca_live", email: "owner@example.com", status: "ACTIVE" },
              { id: "ca_old", email: "old@example.com", status: "EXPIRED" },
              { id: "ca_live", email: "owner@example.com", status: "ACTIVE" },
            ],
          },
        ],
      },
      "gmail",
    );
    expect(result.accounts).toEqual([{ id: "ca_live", label: "owner@example.com", status: "ACTIVE" }]);
    expect(result.accountId).toBe("ca_live");
  });
});
