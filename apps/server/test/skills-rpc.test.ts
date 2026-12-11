import { afterEach, describe, expect, it, vi } from "vitest";
import { connect } from "./support/rpc.js";

const github = () =>
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.startsWith("https://api.github.com/repos/acme/skills/commits/")) return Response.json({ sha: "5ha" });
    if (url === "https://raw.githubusercontent.com/acme/skills/5ha/SKILL.md") {
      return new Response("---\nname: acme-root\ndescription: The root skill\n---\n# Root");
    }
    return new Response("not found", { status: 404 });
  });

afterEach(() => vi.restoreAllMocks());

describe("skills over RPC", () => {
  it("creates, edits, lists and deletes a skill, and refuses to edit one that does not exist", async () => {
    const kiko = await connect("skills-rpc@test");
    const listed = async () => (await kiko.call("skill.list", {})).filter((skill) => skill.name === "trip-planner");

    expect(await listed()).toEqual([]);
    expect(await kiko.call("skill.upsert", { name: "trip-planner", description: "Plans trips", bodyMd: "# Trip planner" })).toMatchObject({
      name: "trip-planner",
      description: "Plans trips",
      bodyMd: "# Trip planner",
    });
    expect(await listed()).toEqual([expect.objectContaining({ name: "trip-planner", description: "Plans trips" })]);

    expect(await kiko.call("skill.update", { name: "trip-planner", description: "Plans trips end to end", bodyMd: "# Trip planner v2" })).toMatchObject({
      name: "trip-planner",
      description: "Plans trips end to end",
    });
    expect(await listed()).toEqual([expect.objectContaining({ description: "Plans trips end to end", bodyMd: "# Trip planner v2" })]);

    expect(await kiko.call("skill.delete", { name: "trip-planner" })).toEqual({ deleted: true });
    expect(await listed()).toEqual([]);
    expect(await kiko.call("skill.delete", { name: "trip-planner" })).toEqual({ deleted: false });
    expect(await kiko.fails("skill.update", { name: "nobody", description: "x", bodyMd: "# x" })).toEqual({ code: "skill_not_found", message: "skill_not_found:nobody" });
    kiko.close();
  }, 30_000);

  it("imports a skill from GitHub and refuses a source it cannot reach", async () => {
    const kiko = await connect("skills-import-rpc@test");
    github();
    const imported = (await kiko.call("skill.import", { source: "acme/skills" })) as readonly { readonly name: string }[];
    expect(imported.map((skill) => skill.name)).toEqual(["acme-root"]);
    expect((await kiko.call("skill.list", {})).find((skill) => skill.name === "acme-root")).toMatchObject({ description: "The root skill" });

    vi.restoreAllMocks();
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("fetch failed"));
    expect(await kiko.fails("skill.import", { source: "acme/other" })).toEqual({ code: "request_failed", message: expect.stringMatching(/^skill_fetch_unreachable:/) });
    kiko.close();
  }, 30_000);
});
