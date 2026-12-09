import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { RoutineStore, type RoutineSchedulerLike } from "../src/automation/routines.js";
import { ExecutionGuards } from "../src/lib/guards.js";
import { CatalogStore } from "../src/mcp/catalog-store.js";
import { PluginStore } from "../src/mcp/plugins.js";
import { SkillStore } from "../src/memory/skills.js";
import { ensureSchema } from "../src/storage/schema.js";
import type { WorkerEnv as Env } from "../src/worker-env.js";
import { connect } from "./support/rpc.js";

const testEnv = env as unknown as Env;

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

describe("schema v7 catalog sources, plugins, and routine scheduling", () => {
  it("seeds default catalog sources once and supports add, toggle, remove, and ETag 304 caching", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("catalog-sources@test"));
    await runInDurableObject(stub, async (_instance, state) => {
      const sql = state.storage.sql;
      ensureSchema(sql);

      const guards = new ExecutionGuards();
      const seenAuthHeaders: string[] = [];
      const seenIfNoneMatch: string[] = [];
      let manifestHits = 0;

      const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const h = new Headers(init?.headers);
        const auth = h.get("authorization");
        if (auth) seenAuthHeaders.push(auth);
        const inm = h.get("if-none-match");
        if (inm) seenIfNoneMatch.push(inm);

        if (url.startsWith("https://registry.modelcontextprotocol.io/v0/servers")) {
          return jsonResponse(
            {
              servers: [
                {
                  server: {
                    name: "com.linear/mcp",
                    title: "Linear",
                    description: "Issue tracking for teams",
                    websiteUrl: "https://linear.app",
                    remotes: [{ type: "streamable-http", url: "https://mcp.linear.app/mcp" }],
                  },
                },
              ],
            },
            200,
            { etag: '"reg-v1"' },
          );
        }
        if (url.includes("custom.example.com/manifest.json")) {
          manifestHits += 1;
          if (inm === '"manifest-v1"') {
            return new Response(null, { status: 304, headers: { etag: '"manifest-v1"' } });
          }
          return jsonResponse(
            {
              items: [
                {
                  slug: "ops-kit",
                  kind: "plugin",
                  name: "Ops Kit",
                  description: "Incident response bundle",
                  category: "Operations",
                  repoUrl: "https://github.com/acme/ops-kit",
                },
              ],
            },
            200,
            { etag: '"manifest-v1"' },
          );
        }
        return new Response("not found", { status: 404 });
      }) as typeof fetch;

      const store = new CatalogStore(
        sql,
        guards,
        { GITHUB_TOKEN: "ghp_test_token" },
        { listMcpViews: () => [], listPlugins: () => [], listSkills: () => [] },
        mockFetch,
      );

      const initial = store.listSources();
      expect(initial.map((s) => s.id)).toEqual([
        "default:anthropic-plugins",
        "default:anthropic-skills",
        "default:composio-toolkits",
        "default:mcp-registry",
      ]);

      // Removing a default source must never be re-seeded on subsequent schema checks.
      expect(store.removeSource("default:anthropic-plugins")).toBe(true);
      expect(store.removeSource("default:anthropic-skills")).toBe(true);
      expect(store.removeSource("default:composio-toolkits")).toBe(true);
      sql.exec(`UPDATE tock_meta SET value = '6' WHERE key = 'schema_version'`);
      ensureSchema(sql);
      expect(store.listSources().map((s) => s.id)).toEqual(["default:mcp-registry"]);

      // Non-HTTPS URL is rejected.
      expect(() =>
        store.addSource({ kind: "manifest-url", label: "Bad", url: "http://evil.example.com/m.json" }),
      ).toThrow("catalog_source_url_must_be_https");

      // Add custom source and explore.
      const custom = store.addSource({
        kind: "manifest-url",
        label: "Acme Catalog",
        url: "https://custom.example.com/manifest.json",
      });
      expect(custom.enabled).toBe(true);

      const explored = await store.explore();
      expect(explored.managedHubs.map((h) => h.id)).toEqual(["composio", "monid", "flovia"]);
      expect(explored.items.map((i) => i.name).sort()).toEqual(["Linear", "Ops Kit"]);
      expect(manifestHits).toBe(1);

      // Force refresh sends If-None-Match and preserves cached items on 304.
      const refreshed = await store.refresh(custom.id);
      expect(refreshed.refreshed).toBe(1);
      expect(seenIfNoneMatch).toContain('"manifest-v1"');
      expect(manifestHits).toBe(2);
      const after304 = await store.explore();
      expect(after304.items.some((i) => i.slug === "ops-kit")).toBe(true);

      // Toggling custom source off hides its items from explore.
      const toggled = store.toggleSource(custom.id, false);
      expect(toggled.enabled).toBe(false);
      const filtered = await store.explore();
      expect(filtered.items.some((i) => i.slug === "ops-kit")).toBe(false);
      expect(filtered.items.some((i) => i.name === "Linear")).toBe(true);
    });
  });

  it("installs, toggles, refreshes, and uninstalls plugins while syncing plugin-owned skills", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("plugins-lifecycle@test"));
    await runInDurableObject(stub, async (_instance, state) => {
      const sql = state.storage.sql;
      ensureSchema(sql);

      const guards = new ExecutionGuards();
      const skills = new SkillStore(sql, guards, "ghp_plugin_token");
      let seenAuthHeader: string | null = null;
      let currentSha = "aaaa1111bbbb2222";

      const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const h = new Headers(init?.headers);
        if (url.startsWith("https://api.github.com/")) {
          seenAuthHeader = h.get("authorization");
        }
        if (url === "https://api.github.com/repos/acme/kit/commits/main") {
          return jsonResponse({ sha: currentSha });
        }
        if (url.endsWith("/.claude-plugin/plugin.json")) {
          return jsonResponse({
            name: "Acme Kit",
            description: "Bundle for sales workflows",
            version: currentSha === "aaaa1111bbbb2222" ? "1.0.0" : "1.1.0",
          });
        }
        if (url.endsWith("/.mcp.json")) {
          return jsonResponse({
            mcpServers: {
              crm: { url: "https://mcp.crm.example.com/mcp", description: "CRM tools" },
            },
          });
        }
        if (url.endsWith("/README.md")) {
          return new Response("# Acme Kit\nDocs here.");
        }
        if (url.includes("/contents/skills?ref=")) {
          return jsonResponse([{ name: "deal-review", path: "skills/deal-review", type: "dir" }]);
        }
        if (url.endsWith("/skills/deal-review/SKILL.md")) {
          return new Response(
            "---\nname: deal-review\ndescription: Review open deals\n---\n# Deal Review\nChecklist.",
          );
        }
        return new Response("not found", { status: 404 });
      }) as typeof fetch;

      const plugins = new PluginStore(
        sql,
        skills,
        guards,
        { GITHUB_TOKEN: "ghp_plugin_token" },
        mockFetch,
      );

      const installed = await plugins.install({
        slug: "acme-kit",
        repoUrl: "https://github.com/acme/kit",
        sourceId: "default:anthropic-plugins",
      });
      expect(seenAuthHeader).toBe("Bearer ghp_plugin_token");
      expect(installed.name).toBe("Acme Kit");
      expect(installed.version).toBe("1.0.0");
      expect(installed.commitSha).toBe("aaaa1111bbbb2222");
      expect(installed.connectors).toHaveLength(1);
      expect(installed.connectors[0]?.name).toBe("crm");
      expect(installed.skills).toHaveLength(1);
      expect(installed.files["skills/deal-review/SKILL.md"]).toContain("# Deal Review");

      const syncedSkill = skills.get("deal-review");
      expect(syncedSkill?.source).toBe("plugin:acme-kit");
      expect(syncedSkill?.enabled).toBe(true);

      // Toggle off disables both plugin and plugin-owned skill.
      const disabled = plugins.toggle("acme-kit", false);
      expect(disabled.enabled).toBe(false);
      expect(skills.get("deal-review")?.enabled).toBe(false);

      // Refresh updates commit/version while preserving enabled=false.
      currentSha = "cccc3333dddd4444";
      const refreshed = await plugins.refresh("acme-kit");
      expect(refreshed.version).toBe("1.1.0");
      expect(refreshed.commitSha).toBe("cccc3333dddd4444");
      expect(refreshed.enabled).toBe(false);
      expect(skills.get("deal-review")?.enabled).toBe(false);

      // Uninstall removes plugin and plugin-owned skill.
      expect(plugins.uninstall("acme-kit")).toBe(true);
      expect(plugins.get("acme-kit")).toBeUndefined();
      expect(skills.get("deal-review")).toBeUndefined();
    });
  });

  it("computes nextRunAt for routines and executes routine.runNow over WS RPC", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("routine-next-run@test"));
    await runInDurableObject(stub, async (_instance, state) => {
      const sql = state.storage.sql;
      ensureSchema(sql);
      const jobs = new Map<string, number>();
      let seq = 0;
      const fakeScheduler: RoutineSchedulerLike = {
        async set(when) {
          const id = `job-${++seq}`;
          const t =
            when instanceof Date
              ? Math.floor(when.getTime() / 1000)
              : typeof when === "number"
                ? Math.floor(Date.now() / 1000) + when
                : Math.floor(Date.now() / 1000) + 60;
          jobs.set(id, t);
          return { id };
        },
        async every() {
          return { id: `job-${++seq}` };
        },
        async get(id) {
          const time = jobs.get(id);
          return time !== undefined ? { time } : undefined;
        },
        async cancel(id) {
          return jobs.delete(id);
        },
      };

      const routines = new RoutineStore(sql, fakeScheduler);
      const now = new Date("2026-05-01T10:00:00Z");

      const daily = await routines.upsert(
        {
          name: "Daily Digest",
          schedule: "14:30",
          scheduleType: "daily",
          prompt: "Summarize updates",
          checkScript: null,
          quietIfUnchanged: false,
          enabled: true,
        },
        "UTC",
        now,
      );
      const cron = await routines.upsert(
        {
          name: "Hourly Ping",
          schedule: "0 * * * *",
          scheduleType: "cron",
          prompt: "Ping",
          checkScript: null,
          quietIfUnchanged: false,
          enabled: true,
        },
        "UTC",
        now,
      );
      const disabled = await routines.upsert(
        {
          name: "Paused Task",
          schedule: "09:00",
          scheduleType: "daily",
          prompt: "Sleep",
          checkScript: null,
          quietIfUnchanged: false,
          enabled: false,
        },
        "UTC",
        now,
      );

      const views = await routines.listViews("UTC", now);
      const dailyView = views.find((v) => v.id === daily.id);
      const cronView = views.find((v) => v.id === cron.id);
      const disabledView = views.find((v) => v.id === disabled.id);

      expect(dailyView?.nextRunAt).toBe(Date.parse("2026-05-01T14:30:00Z"));
      expect(cronView?.nextRunAt).toBe(Date.parse("2026-05-01T11:00:00Z"));
      expect(disabledView?.nextRunAt).toBeNull();
    });

    // End-to-end WS RPC: routine.upsert -> routine.list (with nextRunAt) -> routine.runNow
    const tock = await connect("routine-rpc@test");
    const created = (await tock.call("routine.upsert", {
      routine: {
        name: "Silent Check",
        schedule: "0 9 * * *",
        scheduleType: "cron",
        prompt: "Check status",
        checkScript: "return 'ok';",
        quietIfUnchanged: true,
        enabled: true,
      },
    })) as { id: string; nextRunAt: number | null };
    expect(created.id).toBeTruthy();
    expect(typeof created.nextRunAt).toBe("number");

    const listed = await tock.call("routine.list");
    const found = listed.find((r) => r.id === created.id);
    expect(found).toBeDefined();
    expect(typeof found?.nextRunAt).toBe("number");

    const ran = await tock.call("routine.runNow", { routineId: created.id });
    expect(ran).toEqual({ started: true, routineId: created.id });

    const sources = await tock.call("catalog.sources.list");
    expect(sources.length).toBe(4);

    const pluginList = await tock.call("plugin.list");
    expect(pluginList).toEqual([]);
    tock.close();
  });

  it("discovers Composio Toolkits with x-api-key, live search pass-through, and zero secret leakage", async () => {
    const SECRET = "ak_composio_super_secret_do_not_leak_98765";
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("composio-catalog@test"));
    await runInDurableObject(stub, async (_instance, state) => {
      const sql = state.storage.sql;
      ensureSchema(sql);

      // Simulate an existing v7 DB that had not yet seeded composio_source_seeded.
      sql.exec(`DELETE FROM tock_catalog_sources WHERE id = 'default:composio-toolkits'`);
      sql.exec(`DELETE FROM tock_meta WHERE key = 'composio_source_seeded'`);
      ensureSchema(sql);
      expect(
        sql
          .exec<{ id: string }>(`SELECT id FROM tock_catalog_sources WHERE id = 'default:composio-toolkits'`)
          .toArray(),
      ).toHaveLength(1);

      // Disable other default sources so mockFetch only needs Composio.
      for (const id of ["default:mcp-registry", "default:anthropic-plugins", "default:anthropic-skills"]) {
        sql.exec(`UPDATE tock_catalog_sources SET enabled = 0 WHERE id = ?`, id);
      }

      const guards = new ExecutionGuards();

      // 1. Without COMPOSIO_API_KEY: non-fatal empty result with a clear note.
      const storeWithoutKey = new CatalogStore(
        sql,
        guards,
        {},
        { listMcpViews: () => [], listPlugins: () => [], listSkills: () => [] },
        (async () => {
          throw new Error("should_not_fetch_without_key");
        }) as typeof fetch,
      );
      const emptyExplore = await storeWithoutKey.explore();
      expect(emptyExplore.items).toEqual([]);
      const composioSourceNoKey = emptyExplore.sources.find((s) => s.id === "default:composio-toolkits");
      expect(composioSourceNoKey?.lastError).toContain("COMPOSIO_API_KEY");

      // 2. With COMPOSIO_API_KEY: fetches 2 pages, maps fields, and supports live search.
      const requestedUrls: string[] = [];
      const seenApiKeys: Array<string | null> = [];
      let failWithSecret = false;

      const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        requestedUrls.push(url);
        const h = new Headers(init?.headers);
        seenApiKeys.push(h.get("x-api-key"));

        if (failWithSecret) {
          throw new Error(`upstream rejected key ${SECRET}`);
        }

        const parsed = new URL(url);
        const search = parsed.searchParams.get("search");
        const cursor = parsed.searchParams.get("cursor");

        if (search) {
          return jsonResponse({
            items: [
              {
                name: "Gmail",
                slug: "gmail",
                meta: {
                  tools_count: 61,
                  description: "Gmail is Google's email service",
                  logo: "https://logos.composio.dev/api/gmail",
                  app_url: "https://mail.google.com",
                  categories: [{ id: "email", name: "email" }],
                },
              },
              {
                name: "Postmark",
                slug: "postmark",
                meta: {
                  tools_count: 18,
                  description: "Transactional email delivery API",
                  logo: "https://logos.composio.dev/api/postmark",
                  app_url: "https://postmarkapp.com",
                  categories: [{ id: "email", name: "email" }],
                },
              },
            ],
            next_cursor: null,
            total_items: 2,
          });
        }

        if (!cursor) {
          return jsonResponse({
            items: [
              {
                name: "Gmail",
                slug: "gmail",
                meta: {
                  tools_count: 61,
                  description: "Gmail is Google's email service",
                  logo: "https://logos.composio.dev/api/gmail",
                  app_url: "https://mail.google.com",
                  categories: [{ id: "email", name: "email" }],
                },
              },
            ],
            next_cursor: "page-2-cursor",
            total_items: 2177,
          });
        }

        return jsonResponse({
          items: [
            {
              name: "HubSpot",
              slug: "hubspot",
              meta: {
                tools_count: 95,
                description: "CRM and marketing automation platform",
                logo: "https://logos.composio.dev/api/hubspot",
                app_url: "https://hubspot.com",
                categories: [{ id: "crm", name: "crm" }],
              },
            },
          ],
          next_cursor: "page-3-cursor",
          total_items: 2177,
        });
      }) as typeof fetch;

      const store = new CatalogStore(
        sql,
        guards,
        { COMPOSIO_API_KEY: SECRET },
        { listMcpViews: () => [], listPlugins: () => [], listSkills: () => [] },
        mockFetch,
      );

      const explored = await store.explore();
      expect(requestedUrls).toEqual([
        "https://backend.composio.dev/api/v3.1/toolkits?limit=100&sort_by=usage",
        "https://backend.composio.dev/api/v3.1/toolkits?limit=100&sort_by=usage&cursor=page-2-cursor",
      ]);
      expect(seenApiKeys).toEqual([SECRET, SECRET]);

      const gmail = explored.items.find((i) => i.id === "composio:gmail");
      expect(gmail).toBeDefined();
      expect(gmail).toMatchObject({
        id: "composio:gmail",
        slug: "gmail",
        kind: "connector",
        name: "Gmail",
        publisher: "Composio",
        verified: true,
        connectorUrl: "https://connect.composio.dev/mcp",
        authMode: "oauth",
        logoUrl: "https://logos.composio.dev/api/gmail",
        websiteUrl: "https://mail.google.com",
        toolCount: 61,
        categories: ["Email"],
      });

      const hubspot = explored.items.find((i) => i.id === "composio:hubspot");
      expect(hubspot).toMatchObject({
        id: "composio:hubspot",
        toolCount: 95,
        categories: ["CRM"],
      });

      // Live search merges deduplicated results from all 2,177+ apps.
      const searched = await store.explore({ query: "postmark" });
      expect(requestedUrls[2]).toBe(
        "https://backend.composio.dev/api/v3.1/toolkits?search=postmark&limit=40&sort_by=usage",
      );
      expect(searched.items.filter((i) => i.id === "composio:gmail")).toHaveLength(1);
      expect(searched.items.find((i) => i.id === "composio:postmark")).toMatchObject({
        id: "composio:postmark",
        name: "Postmark",
        connectorUrl: "https://connect.composio.dev/mcp",
        toolCount: 18,
      });

      // Zero key leakage in responses.
      expect(JSON.stringify(explored)).not.toContain(SECRET);
      expect(JSON.stringify(searched)).not.toContain(SECRET);

      // Even if an upstream error includes the key, lastError and thrown error redact it.
      failWithSecret = true;
      await store.refresh("default:composio-toolkits");
      const sourcesAfterErr = store.listSources();
      const composioAfterErr = sourcesAfterErr.find((s) => s.id === "default:composio-toolkits");
      expect(composioAfterErr?.lastError).toContain("[redacted]");
      expect(JSON.stringify(sourcesAfterErr)).not.toContain(SECRET);
    });
  });
});
