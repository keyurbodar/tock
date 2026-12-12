import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { catalogHandlers } from "../src/do/handlers/catalog.js";
import { Catalog, CatalogInvalid } from "../src/mcp/Catalog.js";
import { connect } from "./support/rpc.js";

afterEach(() => vi.restoreAllMocks());

const REPO = "https://github.com/acme/kit";
const RAW = "https://raw.githubusercontent.com/acme/kit/";

const github = (state: { sha: string; down?: boolean }) =>
  (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new Request(input as RequestInfo, init).url;
    if (state.down) throw new TypeError("fetch failed");
    if (url === "https://api.github.com/repos/acme/kit/commits/main") return Response.json({ sha: state.sha });
    if (url.startsWith("https://api.github.com/repos/acme/kit/git/trees/")) {
      return Response.json({ tree: [".claude-plugin/plugin.json", "README.md", "commands/ship.md"].map((path) => ({ path, type: "blob" })) });
    }
    if (url === `${RAW}${state.sha}/.claude-plugin/plugin.json`) return Response.json({ name: "Acme Kit", version: state.sha === "c0ffee" ? "1.0.0" : "1.1.0" });
    if (url === `${RAW}${state.sha}/README.md` || url === `${RAW}main/README.md`) return new Response("# Acme Kit");
    if (url === `${RAW}${state.sha}/commands/ship.md`) return new Response("---\ndescription: Ship it\n---\nShip.");
    if (url === "https://api.github.com/repos/acme/skills/commits/main") return Response.json({ sha: "b2" });
    if (url === "https://api.github.com/repos/acme/skills/contents/skills?ref=main") return Response.json([{ name: "deal-review", type: "dir", path: "skills/deal-review" }]);
    if (url === "https://raw.githubusercontent.com/acme/skills/main/skills/deal-review/SKILL.md") {
      return new Response("---\nname: Deal Review\ndescription: Review open deals\n---\n# Deal review");
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;

describe("plugin RPCs", () => {
  it("inspects, installs, reads, disables, refreshes and uninstalls a GitHub plugin", async () => {
    const remote = { sha: "c0ffee" };
    vi.spyOn(globalThis, "fetch").mockImplementation(github(remote));
    const kiko = await connect("rpc-plugins@test");
    expect(await kiko.call("catalog.inspectPlugin", { slug: "acme-kit", repoUrl: REPO })).toMatchObject({
      name: "Acme Kit",
      version: "1.0.0",
      commands: [{ name: "ship", description: "Ship it" }],
    });
    expect(await kiko.call("catalog.readRepoFile", { repoUrl: REPO, path: "README.md" })).toEqual({ path: "README.md", content: "# Acme Kit" });

    expect(await kiko.call("plugin.install", { slug: "acme-kit", repoUrl: REPO })).toMatchObject({ slug: "acme-kit", name: "Acme Kit", commitSha: "c0ffee", enabled: true });
    expect(await kiko.call("plugin.list")).toEqual([expect.objectContaining({ slug: "acme-kit", version: "1.0.0" })]);
    expect(await kiko.call("plugin.readFile", { slug: "acme-kit", path: "README.md" })).toEqual({ path: "README.md", content: "# Acme Kit" });
    expect(await kiko.call("plugin.toggle", { slug: "acme-kit", enabled: false })).toMatchObject({ slug: "acme-kit", enabled: false });

    remote.sha = "beef01";
    expect(await kiko.call("plugin.refresh", { slug: "acme-kit" })).toMatchObject({ slug: "acme-kit", commitSha: "beef01", version: "1.1.0", enabled: false });

    expect(await kiko.call("plugin.uninstall", { slug: "acme-kit" })).toEqual({ deleted: true });
    expect(await kiko.call("plugin.uninstall", { slug: "acme-kit" })).toEqual({ deleted: false });
    expect(await kiko.call("plugin.list")).toEqual([]);
    kiko.close();
  });

  it("refuses a plugin, a file or a repository it cannot use", async () => {
    const remote = { sha: "c0ffee", down: false };
    vi.spyOn(globalThis, "fetch").mockImplementation(github(remote));
    const kiko = await connect("rpc-plugins-refused@test");
    for (const [tag, payload] of [
      ["plugin.toggle", { slug: "nope", enabled: false }],
      ["plugin.refresh", { slug: "nope" }],
    ] as const) {
      expect(await kiko.fails(tag, payload as never), tag).toMatchObject({ code: "plugin_not_found" });
    }
    await kiko.call("plugin.install", { slug: "acme-kit", repoUrl: REPO });
    expect(await kiko.fails("plugin.readFile", { slug: "acme-kit", path: "missing.md" })).toMatchObject({ code: "plugin_file_not_found" });
    expect(await kiko.fails("catalog.readRepoFile", { repoUrl: "https://gitlab.com/acme/kit", path: "README.md" })).toMatchObject({ code: "unsupported_plugin_repo_url" });
    expect(await kiko.fails("plugin.upload", { filename: "kit.zip", contentBase64: btoa("not a zip") })).toMatchObject({ code: "invalid_upload_archive" });
    remote.down = true;
    expect(await kiko.fails("catalog.inspectPlugin", { slug: "acme-kit", repoUrl: REPO })).toMatchObject({ code: "request_failed" });
    expect(await kiko.fails("plugin.install", { slug: "other-kit", repoUrl: "https://github.com/acme/other" })).toMatchObject({ code: "request_failed" });
    expect((await kiko.call("plugin.list")).map((plugin) => plugin.slug)).toEqual(["acme-kit"]);
    kiko.close();
  });
});

describe("catalog RPCs", () => {
  it("adds a GitHub skills source, explores its skills, disables, refreshes and removes it", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(github({ sha: "c0ffee" }));
    const kiko = await connect("rpc-catalog-sources@test");
    const source = await kiko.call("catalog.sources.add", { kind: "github-skills", label: "Team skills", url: "https://github.com/acme/skills" });
    expect(source).toMatchObject({ kind: "github-skills", label: "Team skills", enabled: true, itemCount: 1 });
    expect(await kiko.call("catalog.sources.list")).toContainEqual(expect.objectContaining({ id: source.id, enabled: true }));

    const explored = await kiko.call("catalog.explore", { query: "deal" });
    expect(explored.items.map((item) => item.slug)).toContain("deal-review");

    expect(await kiko.call("catalog.sources.toggle", { id: source.id, enabled: false })).toMatchObject({ id: source.id, enabled: false });
    expect(await kiko.call("catalog.refresh", { sourceId: source.id })).toMatchObject({ refreshed: 1, sources: expect.arrayContaining([expect.objectContaining({ id: source.id })]) });
    expect(await kiko.call("catalog.tools", { itemId: "skill:deal-review" })).toEqual({ tools: [] });

    expect(await kiko.call("catalog.sources.remove", { id: source.id })).toEqual({ deleted: true });
    expect((await kiko.call("catalog.sources.list")).map((held) => held.id)).not.toContain(source.id);
    kiko.close();
  });

  it("lists a skills repo from its plugin marketplace while GitHub's API refuses Cloudflare's shared IPs", async () => {
    const raw = "https://raw.githubusercontent.com/acme/skills/main/";
    vi.spyOn(globalThis, "fetch").mockImplementation((async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new Request(input as RequestInfo, init).url;
      if (url.startsWith("https://api.github.com/")) return Response.json({ message: "API rate limit exceeded" }, { status: 403 });
      if (url === `${raw}.claude-plugin/marketplace.json`) {
        return Response.json({ plugins: [{ name: "team", skills: ["./skills/deal-review", "./skills/forecast/", "./docs/guide"] }, { name: "other" }] });
      }
      if (url === `${raw}skills/deal-review/SKILL.md`) return new Response("---\nname: Deal Review\ndescription: Review open deals\n---\n# Deal review");
      if (url === `${raw}skills/forecast/SKILL.md`) return new Response("---\nname: Forecast\ndescription: Quarter forecast\n---\n# Forecast");
      return new Response("not found", { status: 404 });
    }) as typeof fetch);
    const kiko = await connect("rpc-catalog-marketplace@test");
    const source = await kiko.call("catalog.sources.add", { kind: "github-skills", label: "Team skills", url: "https://github.com/acme/skills" });
    expect(source).toMatchObject({ itemCount: 2 });
    expect((await kiko.call("catalog.explore", { kind: "skill" })).items.map((item) => item.slug)).toEqual(
      expect.arrayContaining(["deal-review", "forecast"]),
    );
    kiko.close();
  });

  it("refuses a source it does not know or cannot read", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation((async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch);
    const kiko = await connect("rpc-catalog-refused@test");
    expect(await kiko.fails("catalog.sources.toggle", { id: "nope", enabled: false })).toMatchObject({ code: "catalog_source_not_found" });
    expect(await kiko.fails("catalog.refresh", { sourceId: "nope" })).toMatchObject({ code: "catalog_source_not_found" });
    expect(await kiko.fails("catalog.sources.add", { kind: "github-skills", label: "Down", url: "https://github.com/acme/skills" })).toMatchObject({ code: "request_failed" });
    kiko.close();
  });
});

describe("catalog handlers over a failing or populated catalog", () => {
  const run = <A, E>(effect: Effect.Effect<A, E, Catalog>, catalog: Partial<Catalog["Service"]>) =>
    Effect.runPromiseExit(effect.pipe(Effect.provideService(Catalog, catalog as Catalog["Service"])));
  const invalid = new CatalogInvalid({ code: "catalog_source_not_found", subject: "x" } as never);

  it("answers an app's tools, and fails the request when they cannot be fetched", async () => {
    const tools = [{ name: "Send email", slug: "GMAIL_SEND", description: "Sends a message" }];
    expect(await run(catalogHandlers["catalog.tools"]({ itemId: "composio:gmail" }), { fetchItemTools: () => Effect.succeed(tools) })).toEqual(Exit.succeed({ tools }));
    const failed = await run(catalogHandlers["catalog.tools"]({ itemId: "composio:gmail" }), { fetchItemTools: () => Effect.fail(invalid) });
    expect(Exit.isFailure(failed)).toBe(true);
  });

  it("fails an explore the catalog cannot answer", async () => {
    const failed = await run(catalogHandlers["catalog.explore"]({}), { explore: () => Effect.fail(invalid) });
    expect(Exit.isFailure(failed)).toBe(true);
  });
});
