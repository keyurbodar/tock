import { env, runInDurableObject } from "cloudflare:test";
import * as Guards from "../src/runtime/Guards.js";
import { describe, expect, it } from "vitest";
import type { WorkerEnv as Env } from "../src/worker-env.js";
import { pluginsWith } from "./support/domain.js";

const testEnv = env as unknown as Env;
const REPO = "https://github.com/acme/kit";
const RAW = "https://raw.githubusercontent.com/acme/kit/c0ffee/";

const github = (override: (url: string) => Response | undefined = () => undefined) =>
  (async (input: RequestInfo | URL) => {
    const url = String(input);
    const answer = override(url);
    if (answer) return answer;
    if (url === "https://api.github.com/repos/acme/kit/commits/main") return Response.json({ sha: "c0ffee" });
    if (url === "https://api.github.com/repos/acme/kit/git/trees/c0ffee?recursive=1") {
      return Response.json({
        tree: ["/.claude-plugin/plugin.json", "/README.md", "/commands/ship.md"].map((path) => ({ path: path.slice(1), type: "blob" })),
      });
    }
    if (url === `${RAW}.claude-plugin/plugin.json`) return Response.json({ name: "Acme Kit", version: "1.0.0" });
    if (url === `${RAW}README.md`) return new Response("# Acme Kit");
    if (url === `${RAW}commands/ship.md`) return new Response("---\ndescription: Ship it\n---\nShip.");
    return new Response("not found", { status: 404 });
  }) as typeof fetch;

const install = (plugins: ReturnType<typeof pluginsWith>["plugins"]) => plugins.install({ slug: "acme-kit", repoUrl: REPO });

describe("installing a plugin from GitHub", () => {
  it("installs the manifest, README and commands it finds", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("plugin-remote-ok@test"));
    await runInDurableObject(stub, async (_instance, state) => {
      const { plugins } = pluginsWith(state, {}, github());
      const installed = await install(plugins);
      expect(installed).toMatchObject({ name: "Acme Kit", version: "1.0.0" });
      expect(plugins.get("acme-kit")?.commands?.map((c) => c.name)).toEqual(["ship"]);
    });
  });

  it("fails as unreachable when GitHub cannot be reached", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("plugin-remote-unreachable@test"));
    await runInDurableObject(stub, async (_instance, state) => {
      const { plugins } = pluginsWith(state, {}, github((url) => {
        if (url.includes("/commits/")) throw new TypeError("fetch failed");
        return undefined;
      }));
      await expect(install(plugins)).rejects.toMatchObject({ _tag: "PluginFetchFailed", reason: "unreachable", step: "commit" });
      expect(plugins.get("acme-kit")).toBeUndefined();
    });
  });

  it("fails, instead of installing without it, when GitHub errors on a file", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("plugin-remote-file-500@test"));
    await runInDurableObject(stub, async (_instance, state) => {
      const { plugins } = pluginsWith(state, {}, github((url) => (url === `${RAW}README.md` ? new Response("boom", { status: 500 }) : undefined)));
      await expect(install(plugins)).rejects.toMatchObject({ _tag: "PluginFetchFailed", reason: "http", step: "fetch", status: 500 });
      expect(plugins.get("acme-kit")).toBeUndefined();
    });
  });

  it("fails, and installs nothing, when the slice runs out of subrequests mid-install", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("plugin-remote-budget@test"));
    await runInDurableObject(stub, async (_instance, state) => {
      const { domain, plugins } = pluginsWith(state, {}, github());
      domain.runSync(Guards.Guards.use((guards) => guards.recordSubrequest(32)));
      await expect(install(plugins)).rejects.toMatchObject({ _tag: "SubrequestBudgetError", limit: 35 });
      expect(plugins.get("acme-kit")).toBeUndefined();
    });
  });
});
