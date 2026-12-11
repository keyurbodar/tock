import { newPluginId } from "@kiko/protocol";
import { describe, expect, it } from "vitest";
import {
  encodeGitHubPath,
  isPluginId,
  rawGitHubHeaders,
  resolvePluginSlug,
  skillFallbackName,
} from "../src/mcp/plugin-bundle.js";

describe("plugin bundle naming", () => {
  it("recognises only minted plugin ids", () => {
    const id = newPluginId();
    expect([isPluginId(id), isPluginId(` ${id} `), isPluginId("acme-kit"), isPluginId("plg_short")]).toEqual([true, true, false, false]);
  });

  it("keeps a minted id verbatim and turns anything else into a slug", () => {
    const id = newPluginId();
    expect(resolvePluginSlug(`  ${id}  `)).toBe(id);
    expect(resolvePluginSlug("  Acme Sales Kit! ")).toBe("acme-sales-kit");
  });

  it("names a skill after its folder, or after the plugin when it sits at the root", () => {
    expect(skillFallbackName("SKILL.md", "acme-kit")).toBe("acme-kit");
    expect(skillFallbackName("skills/deal-review/SKILL.md", "acme-kit")).toBe("deal-review");
  });

  it("encodes each path segment for a raw GitHub URL and drops empty ones", () => {
    expect(encodeGitHubPath("/skills//deal review/SKILL #1.md")).toBe("skills/deal%20review/SKILL%20%231.md");
  });

  it("sends the deployment's GitHub token to raw GitHub only when there is one", () => {
    expect(rawGitHubHeaders({ GITHUB_TOKEN: " ghp_secret " })).toEqual({ "user-agent": "kiko-agent", authorization: "Bearer ghp_secret" });
    expect(rawGitHubHeaders({ GITHUB_TOKEN: "" })).toEqual({ "user-agent": "kiko-agent" });
  });
});
