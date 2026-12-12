import { env, runInDurableObject } from "cloudflare:test";
import { newSkillId } from "@kiko/protocol";
import { describe, expect, it } from "vitest";
import type { WorkerEnv as Env } from "../src/worker-env.js";
import * as Guards from "../src/runtime/Guards.js";
import { pluginsWith } from "./support/domain.js";

const testEnv = env as unknown as Env;

const github = (requested: string[]) =>
  (async (input: RequestInfo | URL) => {
    const url = String(input);
    requested.push(url);
    if (url.startsWith("https://api.github.com/repos/acme/skills/commits/")) return Response.json({ sha: "5ha" });
    if (url === "https://raw.githubusercontent.com/acme/skills/5ha/skills/deal-review/SKILL.md") {
      return new Response("---\nname: deal-review\ndescription: Review open deals\n---\n# Deal review");
    }
    if (url === "https://raw.githubusercontent.com/acme/skills/5ha/SKILL.md") {
      return new Response("---\nname: acme-root\ndescription: The root skill\n---\n# Root");
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;

describe("importing skills", () => {
  it("imports a skill from the forms people paste: npx skills add with --skill, a tree URL, and owner/repo", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("skills-import-forms@test"));
    await runInDurableObject(stub, async (_instance, state) => {
      const requested: string[] = [];
      const { skills } = pluginsWith(state, {}, github(requested));
      const names = async (source: string) => (await skills.importSource(source)).map((skill) => skill.name);
      expect(await names("npx skills add https://github.com/acme/skills --skill deal-review")).toEqual(["deal-review"]);
      expect(await names("https://github.com/acme/skills.git/tree/main/skills/deal-review/")).toEqual(["deal-review"]);
      expect(await names("acme/skills")).toEqual(["acme-root"]);
      expect(requested.filter((url) => url.includes("/commits/"))).toEqual([
        "https://api.github.com/repos/acme/skills/commits/main",
        "https://api.github.com/repos/acme/skills/commits/main",
        "https://api.github.com/repos/acme/skills/commits/main",
      ]);
      expect(skills.get("deal-review")?.description).toBe("Review open deals");
    });
  });

  it("keeps a minted skill id as the skill's key instead of slugifying it", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("skills-minted-id@test"));
    await runInDurableObject(stub, async (_instance, state) => {
      const { skills } = pluginsWith(state);
      const id = newSkillId();
      const saved = await skills.upsert({ name: id, bodyMd: "# Untitled skill" });
      expect(saved.name).toBe(id);
      expect(skills.get(id)?.name).toBe(id);
    });
  });

  it("fails an import as unreachable when GitHub cannot be reached, and when the skill file is missing", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("skills-import-failures@test"));
    await runInDurableObject(stub, async (_instance, state) => {
      const down = pluginsWith(state, {}, (async () => {
        throw new TypeError("fetch failed");
      }) as typeof fetch);
      await expect(down.skills.importSource("acme/skills")).rejects.toMatchObject({ _tag: "SkillImportFailed", reason: "unreachable" });
      const { skills } = pluginsWith(state, {}, github([]));
      await expect(skills.importSource("acme/skills/skills/missing")).rejects.toMatchObject({ _tag: "SkillImportFailed", reason: "github_fetch" });
    });
  });

  it("fails an import that would exceed the slice's subrequest budget", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("skills-import-budget@test"));
    await runInDurableObject(stub, async (_instance, state) => {
      const { domain, skills } = pluginsWith(state, {}, github([]));
      domain.runSync(Guards.Guards.use((guards) => guards.recordSubrequest(35)));
      await expect(skills.importSource("acme/skills")).rejects.toMatchObject({ _tag: "SubrequestBudgetError", limit: 35 });
    });
  });

  it("finds a skill by its display name to delete it, and lists installed skills with their descriptions", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("skills-names@test"));
    await runInDurableObject(stub, async (_instance, state) => {
      const { skills } = pluginsWith(state);
      await skills.upsert({ bodyMd: "---\nname: deal-review\ndescription: Review open deals\n---\n# Deals" });
      expect(skills.renderIndex()).toBe("- deal-review — Review open deals");
      expect(skills.delete("Deal Review")).toBe(true);
      expect(skills.get("deal-review")).toBeUndefined();
    });
  });
});
