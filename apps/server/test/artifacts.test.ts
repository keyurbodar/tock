import { env, runInDurableObject, SELF } from "cloudflare:test";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "vitest";
import { Artifacts } from "../src/files/Artifacts.js";
import { ArtifactFormulaFailed, type FormulaRunner } from "../src/files/artifact-evaluate.js";
import { artifactDraftDir, artifactWorkspaceDir } from "../src/files/artifact-model.js";
import { Workspace } from "../src/files/Workspace.js";
import type { TockDO } from "../src/do/index.js";
import { makeDomainRuntime } from "../src/platform/DomainRuntime.js";
import type { DoScheduler } from "../src/platform/DoTasks.js";
import type { WorkerEnv as Env } from "../src/worker-env.js";
import { domainOf, manualClock, promised, runtimeFor, syncView, testSeed } from "./support/domain.js";
import { connect } from "./support/rpc.js";

const testEnv = env as unknown as Env;

function createMockScheduler(): {
  readonly scheduler: DoScheduler;
  readonly activeJobs: Map<string, { intervalSeconds: number; artifactId: string }>;
  readonly cancelled: string[];
} {
  let seq = 0;
  const activeJobs = new Map<string, { intervalSeconds: number; artifactId: string }>();
  const cancelled: string[] = [];
  const unused = () => Promise.reject(new Error("artifacts only schedule recurring refreshes"));
  const scheduler: DoScheduler = {
    set: unused,
    get: unused,
    list: unused,
    async every(intervalSeconds, _callback, payload) {
      const id = `job-${++seq}`;
      activeJobs.set(id, { intervalSeconds, artifactId: (payload as { artifactId: string }).artifactId });
      return { id };
    },
    async cancel(id) {
      cancelled.push(id);
      return activeJobs.delete(id);
    },
  };
  return { scheduler, activeJobs, cancelled };
}

function installWriteCounter(sql: SqlStorage): {
  rowsWritten: () => number;
  reset: () => void;
  restore: () => void;
} {
  const original = sql.exec.bind(sql);
  let cursors: SqlStorageCursor<Record<string, SqlStorageValue>>[] = [];
  sql.exec = ((query: string, ...bindings: unknown[]) => {
    const cursor = original(query, ...bindings);
    cursors.push(cursor);
    return cursor;
  }) as typeof sql.exec;
  return {
    rowsWritten: () => cursors.reduce((sum, c) => sum + c.rowsWritten, 0),
    reset: () => {
      cursors = [];
    },
    restore: () => {
      sql.exec = original;
    },
  };
}

describe("Server Artifact Engine", () => {
  it("runs full draft -> publish -> theme patch -> zero-LLM refresh with SHA-256 skip -> rollback -> delete lifecycle", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("artifact-lifecycle@test"));
    await runInDurableObject(stub, async (_instance, state) => {
      const sql = state.storage.sql;
      const mockSched = createMockScheduler();
      const domain = makeDomainRuntime(testSeed({ ctx: state, env: testEnv, scheduler: mockSched.scheduler }));
      const workspace = syncView(domain, domain.runSync(Workspace));
      const store = promised(domain, domain.runSync(Artifacts));
      const runFormula: FormulaRunner = (_code, params) =>
        Effect.sync(() => {
          const sources = params.sources as { metrics: { revenue: number; cost: number } };
          return sources.metrics.revenue - sources.metrics.cost;
        });

      workspace.write("/workspace/channels/ch-analytics/data/metrics.json", JSON.stringify({ revenue: 100, cost: 40 }));

      // 1. Draft with default sunset palette and default on-visit policy (0 alarms)
      const draft = await store.createOrUpdateDraft({
        id: "rev-dash",
        slug: "revenue-dashboard",
        title: "Revenue Dashboard",
        kind: "data",
        channelId: "ch-analytics",
        sources: [{ id: "metrics", kind: "workspace", path: "/workspace/channels/ch-analytics/data/metrics.json" }],
        formulas: [{ id: "profit", code: "return params.sources.metrics.revenue - params.sources.metrics.cost;" }],
        markdown: "# Weekly Revenue\n\nLive metrics overview.",
      });

      expect(draft.id).toBe("rev-dash");
      expect(draft.slug).toBe("revenue-dashboard");
      expect(draft.theme.palette).toBe("sunset");
      expect(draft.refreshPolicy).toBe("on-visit");
      expect(draft.publishedVersion).toBe(0);
      expect(draft.activeDraftId).toBeTruthy();
      expect(mockSched.activeJobs.size).toBe(0);

      // Verify draft mirrored into tree filesystem, under a directory that carries the artifact id
      const draftDir = artifactDraftDir(draft, draft.activeDraftId!);
      expect(draftDir).toBe(`/workspace/channels/ch-analytics/artifacts/revenue-dashboard-rev-dash/drafts/${draft.activeDraftId}`);
      expect(workspace.read(`${draftDir}/manifest.json`)).toContain('"profit"');
      expect(workspace.read(`${draftDir}/theme.json`)).toContain('"palette": "sunset"');
      expect(workspace.read(`${draftDir}/content.md`)).toContain("Weekly Revenue");

      // 2. Publish immutable checkpoint v1; its formulas are evaluated, so v1 already carries their values
      const { version: v1, artifact: afterPublish } = await store.publish("rev-dash", "Initial publish", runFormula);
      expect(v1.version).toBe(1);
      expect(v1.summary).toBe("Initial publish");
      expect(v1.theme.palette).toBe("sunset");
      expect(v1.html).toContain("Revenue Dashboard");
      expect(v1.html).toContain('data-artifact-palette="sunset"');
      expect(v1.html).toContain('"metrics"');
      expect((v1.manifest.data as Record<string, unknown>).profit).toBe(60);
      expect(v1.manifestHash).toMatch(/^[a-f0-9]{64}$/);

      expect(afterPublish.publishedVersion).toBe(1);
      expect(afterPublish.activeDraftId).toBeNull();
      const pubDir = artifactWorkspaceDir(afterPublish);
      expect(workspace.read(`${pubDir}/index.html`)).toBe(v1.html);

      // 3. Zero-LLM theme patch updates in-place WITHOUT creating fake checkpoint version churn!
      const themed = await store.updateTheme("rev-dash", { palette: "ocean", accent: "#0284c7", mode: "dark" });
      expect(themed.theme.palette).toBe("ocean");
      expect(themed.theme.accent).toBe("#0284c7");
      expect(themed.publishedVersion).toBe(1);

      const v1Themed = (await store.getVersion("rev-dash", 1))!;
      expect(v1Themed.theme.palette).toBe("ocean");
      expect(v1Themed.html).toContain("#0284c7");
      expect(v1Themed.manifestHash).not.toBe(v1.manifestHash);

      // 4. Zero-LLM refresh: unchanged data is a SHA-256 skip with 0 SQLite writes; changed data writes a version
      const counter = installWriteCounter(sql);
      try {
        const unchanged = await store.refresh("rev-dash", runFormula);
        expect(unchanged.changed).toBe(false);
        expect(unchanged.skipped).toBe(true);
        expect(unchanged.version).toBe(1);
        expect(counter.rowsWritten()).toBe(0);
      } finally {
        counter.restore();
      }

      workspace.write("/workspace/channels/ch-analytics/data/metrics.json", JSON.stringify({ revenue: 150, cost: 40 }));
      const r1 = await store.refresh("rev-dash", runFormula);
      expect(r1.changed).toBe(true);
      expect(r1.skipped).toBe(false);
      expect(r1.version).toBe(2);
      const v2 = (await store.getVersion("rev-dash", 2))!;
      expect((v2.manifest.data as Record<string, unknown>).profit).toBe(110);
      expect(v2.html).toContain("110");

      const r2 = await store.refresh("rev-dash", runFormula);
      expect(r2.changed).toBe(false);
      expect(r2.skipped).toBe(true);
      expect(r2.version).toBe(2);
      expect(r2.hash).toBe(r1.hash);

      // Mutate source data -> refresh detects SHA-256 change and writes v3
      workspace.write("/workspace/channels/ch-analytics/data/metrics.json", JSON.stringify({ revenue: 200, cost: 40 }));
      const r3 = await store.refresh("rev-dash", runFormula);
      expect(r3.changed).toBe(true);
      expect(r3.skipped).toBe(false);
      expect(r3.version).toBe(3);
      expect(r3.hash).not.toBe(r1.hash);
      expect(((await store.getVersion("rev-dash", 3))!.manifest.data as Record<string, unknown>).profit).toBe(160);

      // 5. Rollback to v1 creates new version v4 cleanly without mutating v1..v3
      const { version: rolled } = await store.rollback("rev-dash", 1);
      expect(rolled.version).toBe(4);
      expect(rolled.theme.palette).toBe("ocean");
      expect(rolled.manifestHash).toBe(v1Themed.manifestHash);
      expect((await store.get("rev-dash"))!.theme.palette).toBe("ocean");
      expect((await store.listVersions("rev-dash")).map((v) => v.version)).toEqual([4, 3, 2, 1]);

      // 6. Refresh policy scheduling: only 5m/1h/1d/1w schedule alarms; on-visit cancels
      await store.createOrUpdateDraft({
        id: "rev-dash",
        title: "Revenue Dashboard",
        kind: "data",
        refreshPolicy: "1h",
      });
      expect(mockSched.activeJobs.size).toBe(1);
      const [job] = [...mockSched.activeJobs.values()];
      expect(job).toEqual({ intervalSeconds: 3600, artifactId: "rev-dash" });

      await store.createOrUpdateDraft({
        id: "rev-dash",
        title: "Revenue Dashboard",
        kind: "data",
        refreshPolicy: "on-visit",
      });
      expect(mockSched.activeJobs.size).toBe(0);
      expect(mockSched.cancelled.length).toBe(1);

      // 7. Delete cleans up DB tables and workspace files
      expect(await store.delete("rev-dash")).toBe(true);
      expect(await store.get("rev-dash")).toBeUndefined();
      expect(await store.listVersions("rev-dash")).toEqual([]);
      expect(workspace.list("/workspace/channels").filter((e) => e.path.startsWith(pubDir))).toEqual([]);
      expect(await store.delete("rev-dash")).toBe(false);
    });
  });

  it("re-evaluates a stale on-visit artifact once per staleness window and serves the last version when that fails", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("artifact-on-visit@test"));
    await runInDurableObject(stub, async (_instance, state) => {
      const domain = runtimeFor(state);
      let now = Date.now();
      const clock = manualClock(() => now);
      const run = <A, E>(effect: Effect.Effect<A, E>) =>
        domain.runPromise(effect.pipe(Effect.provideService(Clock.Clock, clock)));
      const artifacts = domain.runSync(Artifacts);
      let evaluations = 0;
      const seven: FormulaRunner = () =>
        Effect.sync(() => {
          evaluations += 1;
          return 7;
        });

      await run(artifacts.createOrUpdateDraft({ id: "visit", title: "Visit", kind: "data", formulas: [{ id: "seven", code: "return 7;" }] }));
      const { version } = await run(artifacts.publish("visit", "", seven));
      expect(evaluations).toBe(1);

      now += 6 * 60_000;
      expect((await run(artifacts.render("visit", undefined, seven)))?.version).toBe(1);
      expect(evaluations).toBe(2);

      // The unchanged check counts as a refresh, so the next view inside the window serves without evaluating.
      now += 60_000;
      expect((await run(artifacts.render("visit", undefined, seven)))?.version).toBe(1);
      expect(evaluations).toBe(2);

      now += 6 * 60_000;
      const failing: FormulaRunner = () => Effect.fail(new ArtifactFormulaFailed({ detail: "boom" }));
      expect(await run(artifacts.render("visit", undefined, failing))).toEqual({
        html: version.html,
        version: 1,
        manifestHash: version.manifestHash,
      });
    });
  });

  it("serves immutable edge-cached HTTP /api/artifacts/:id/v/:version, latest /api/artifacts/:id, WS RPCs, and broadcasts", async () => {
    const owner = "artifact-http-rpc@test";
    const kiko = await connect(owner);
    const statsPath = "/workspace/channels/ch-main/data/stats.json";
    await kiko.call("workspace.write", { path: statsPath, content: JSON.stringify({ signups: 42, active: 28 }) });

    const createdId = await runInDurableObject(kiko.stub as DurableObjectStub<TockDO>, async (instance) => {
      const artifact = await domainOf(instance).runPromise(
        Artifacts.use((artifacts) =>
          artifacts.createOrUpdateDraft({
            id: "kpi-page",
            title: "Launch KPI Page",
            kind: "data",
            channelId: "ch-main",
            sources: [{ id: "stats", kind: "workspace", path: statsPath }],
            formulas: [{ id: "activationPct", code: "return Math.round((params.sources.stats.active / params.sources.stats.signups) * 100);" }],
          }),
        ),
      );
      expect(artifact.theme.palette).toBe("sunset");
      return artifact.id;
    });

    expect(createdId).toBe("kpi-page");

    // Verify WS RPC: artifact.list & artifact.get
    const listed = await kiko.call("artifact.list", {});
    expect(listed.artifacts.map((a) => a.id)).toContain("kpi-page");

    const fetched = await kiko.call("artifact.get", { artifactId: "kpi-page" });
    expect(fetched.artifact?.title).toBe("Launch KPI Page");
    expect(fetched.artifact?.theme.palette).toBe("sunset");

    // Draft-only returns 404 on HTTP until published
    const unpublishedHttp = await SELF.fetch("https://kiko.local/api/artifacts/kpi-page", {
      headers: { "x-kiko-owner": owner },
    });
    expect(unpublishedHttp.status).toBe(404);

    // Publish via WS RPC and verify artifact.updated broadcast
    const published = await kiko.call("artifact.publish", { artifactId: "kpi-page", summary: "v1 launch" });
    expect(published.version.version).toBe(1);
    expect(published.artifact.publishedVersion).toBe(1);

    await kiko.until(
      () => kiko.events.find((e) => e.event === "artifact.updated" && e.payload.artifactId === "kpi-page" && e.payload.action === "publish"),
      "artifact.updated publish broadcast",
    );

    // HTTP GET /api/artifacts/:id/v/1 -> immutable headers + ETag + 304 Not Modified
    const v1Res = await SELF.fetch("https://kiko.local/api/artifacts/kpi-page/v/1", {
      headers: { "x-kiko-owner": owner },
    });
    expect(v1Res.status).toBe(200);
    expect(v1Res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(v1Res.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
    const v1Etag = v1Res.headers.get("etag");
    expect(v1Etag).toBe(`"${published.version.manifestHash}"`);
    const v1Html = await v1Res.text();
    expect(v1Html).toContain("Launch KPI Page");
    expect(v1Html).toContain('data-artifact-palette="sunset"');
    // Publishing runs the formula in the djs WASM sandbox: 28 / 42 -> 67
    expect(v1Html).toContain("67");

    const v1NotModified = await SELF.fetch("https://kiko.local/api/artifacts/kpi-page/v/1", {
      headers: { "x-kiko-owner": owner, "if-none-match": v1Etag! },
    });
    expect(v1NotModified.status).toBe(304);
    expect(v1NotModified.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");

    // HTTP GET /api/artifacts/:id -> current published version with private, no-cache
    const latestRes = await SELF.fetch("https://kiko.local/api/artifacts/kpi-page", {
      headers: { "x-kiko-owner": owner },
    });
    expect(latestRes.status).toBe(200);
    expect(latestRes.headers.get("cache-control")).toBe("private, no-cache");
    expect(latestRes.headers.get("etag")).toBe(v1Etag);

    // Zero-LLM refresh via WS RPC after the source changes (executes djs WASM formula!)
    await kiko.call("workspace.write", { path: statsPath, content: JSON.stringify({ signups: 40, active: 30 }) });
    const refreshed = await kiko.call("artifact.refresh", { artifactId: "kpi-page" });
    expect(refreshed.changed).toBe(true);
    expect(refreshed.skipped).toBe(false);
    expect(refreshed.version).toBe(2);

    const skippedRefresh = await kiko.call("artifact.refresh", { artifactId: "kpi-page" });
    expect(skippedRefresh.changed).toBe(false);
    expect(skippedRefresh.skipped).toBe(true);
    expect(skippedRefresh.version).toBe(2);

    // Verify v2 HTML contains the recomputed formula value (30 / 40 -> 75)
    const v2Res = await SELF.fetch("https://kiko.local/api/artifacts/kpi-page/v/2", {
      headers: { "x-kiko-owner": owner },
    });
    expect(v2Res.status).toBe(200);
    expect(await v2Res.text()).toContain("75");

    // Patch theme via WS RPC -> updates in-place (still v2, zero version churn!)
    const themed = await kiko.call("artifact.theme.update", {
      artifactId: "kpi-page",
      theme: { palette: "forest", density: "compact" },
    });
    expect(themed.artifact.theme.palette).toBe("forest");
    expect(themed.artifact.publishedVersion).toBe(2);

    // List versions & rollback to v1 -> v3
    const versions = await kiko.call("artifact.versions", { artifactId: "kpi-page" });
    expect(versions.versions.map((v) => v.version)).toEqual([2, 1]);

    const rolled = await kiko.call("artifact.rollback", { artifactId: "kpi-page", version: 1 });
    expect(rolled.version.version).toBe(3);
    expect(rolled.artifact.theme.palette).toBe("sunset");

    // Delete via WS RPC and verify broadcast + 404
    const deleted = await kiko.call("artifact.delete", { artifactId: "kpi-page" });
    expect(deleted.deleted).toBe(true);
    await kiko.until(
      () => kiko.events.find((e) => e.event === "artifact.updated" && e.payload.artifactId === "kpi-page" && e.payload.action === "delete"),
      "artifact.updated delete broadcast",
    );

    const afterDelete = await SELF.fetch("https://kiko.local/api/artifacts/kpi-page", {
      headers: { "x-kiko-owner": owner },
    });
    expect(afterDelete.status).toBe(404);
    kiko.close();
  });
});
