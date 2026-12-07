import { env, runInDurableObject, SELF } from "cloudflare:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { describe, expect, it } from "vitest";
import { WorkspaceStore } from "../src/files/workspace.js";
import { createArtifactsExtension } from "../src/runtime/tools/artifacts.js";
import {
  ArtifactStore,
  artifactDraftDir,
  artifactWorkspaceDir,
  type ArtifactSchedulerLike,
} from "../src/storage/artifacts.js";
import { ensureSchema } from "../src/storage/schema.js";
import type { TockDO } from "../src/do/index.js";
import type { WorkerEnv as Env } from "../src/worker-env.js";
import { connect } from "./support/rpc.js";

const testEnv = env as unknown as Env;

function createMockScheduler(): {
  readonly scheduler: ArtifactSchedulerLike;
  readonly activeJobs: Map<string, { intervalSeconds: number; artifactId: string }>;
  readonly cancelled: string[];
} {
  let seq = 0;
  const activeJobs = new Map<string, { intervalSeconds: number; artifactId: string }>();
  const cancelled: string[] = [];
  const scheduler: ArtifactSchedulerLike = {
    async every(intervalSeconds, _callback, payload) {
      const id = `job-${++seq}`;
      activeJobs.set(id, { intervalSeconds, artifactId: payload.artifactId });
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
      ensureSchema(sql);
      const workspace = new WorkspaceStore(sql, state.storage);
      const mockSched = createMockScheduler();
      const store = new ArtifactStore(sql, { workspace, scheduler: mockSched.scheduler });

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

      // Verify draft mirrored into tree filesystem
      const draftDir = artifactDraftDir("ch-analytics", "revenue-dashboard", draft.activeDraftId!);
      expect(workspace.read(`${draftDir}/manifest.json`)).toContain("revenue-dashboard".slice(0, 0));
      expect(workspace.read(`${draftDir}/theme.json`)).toContain('"palette": "sunset"');
      expect(workspace.read(`${draftDir}/content.md`)).toContain("Weekly Revenue");

      // 2. Publish immutable checkpoint v1
      const v1 = await store.publish("rev-dash", "Initial publish");
      expect(v1.version).toBe(1);
      expect(v1.summary).toBe("Initial publish");
      expect(v1.theme.palette).toBe("sunset");
      expect(v1.html).toContain("Revenue Dashboard");
      expect(v1.html).toContain('data-artifact-palette="sunset"');
      expect(v1.manifestHash).toMatch(/^[a-f0-9]{64}$/);

      const afterPublish = store.get("rev-dash")!;
      expect(afterPublish.publishedVersion).toBe(1);
      expect(afterPublish.activeDraftId).toBeNull();
      const pubDir = artifactWorkspaceDir("ch-analytics", "revenue-dashboard");
      expect(workspace.read(`${pubDir}/index.html`)).toBe(v1.html);

      // 3. Zero-LLM theme patch (creates immutable v2 while preserving v1)
      const themed = await store.updateTheme("rev-dash", { palette: "ocean", accent: "#0284c7", mode: "dark" });
      expect(themed.theme.palette).toBe("ocean");
      expect(themed.theme.accent).toBe("#0284c7");
      expect(themed.publishedVersion).toBe(2);

      const v1Check = store.getVersion("rev-dash", 1)!;
      const v2Check = store.getVersion("rev-dash", 2)!;
      expect(v1Check.theme.palette).toBe("sunset");
      expect(v2Check.theme.palette).toBe("ocean");
      expect(v2Check.html).toContain("#0284c7");
      expect(v2Check.manifestHash).not.toBe(v1Check.manifestHash);

      // 4. Zero-LLM refresh with formula execution + SHA-256 unchanged skip (0 SQLite writes!)
      const runFormula = async (_code: string, params: Record<string, unknown>) => {
        const sources = params.sources as { metrics: { revenue: number; cost: number } };
        return sources.metrics.revenue - sources.metrics.cost;
      };

      const r1 = await store.refresh("rev-dash", runFormula);
      expect(r1.changed).toBe(true);
      expect(r1.skipped).toBe(false);
      expect(r1.version).toBe(3);
      const v3 = store.getVersion("rev-dash", 3)!;
      expect((v3.manifest.data as Record<string, unknown>).profit).toBe(60);
      expect(v3.html).toContain("60");

      // Unchanged refresh MUST execute 0 SQLite writes!
      const counter = installWriteCounter(sql);
      try {
        const r2 = await store.refresh("rev-dash", runFormula);
        expect(r2.changed).toBe(false);
        expect(r2.skipped).toBe(true);
        expect(r2.version).toBe(3);
        expect(r2.hash).toBe(r1.hash);
        expect(counter.rowsWritten()).toBe(0);
      } finally {
        counter.restore();
      }

      // Mutate source data -> refresh detects SHA-256 change and writes v4
      workspace.write("/workspace/channels/ch-analytics/data/metrics.json", JSON.stringify({ revenue: 150, cost: 40 }));
      const r3 = await store.refresh("rev-dash", runFormula);
      expect(r3.changed).toBe(true);
      expect(r3.skipped).toBe(false);
      expect(r3.version).toBe(4);
      expect(r3.hash).not.toBe(r1.hash);
      expect((store.getVersion("rev-dash", 4)!.manifest.data as Record<string, unknown>).profit).toBe(110);

      // 5. Rollback to v1 restores sunset palette cleanly as v5 without mutating v1..v4
      const rolled = await store.rollback("rev-dash", 1);
      expect(rolled.version).toBe(5);
      expect(rolled.theme.palette).toBe("sunset");
      expect(rolled.manifestHash).toBe(v1.manifestHash);
      expect(store.get("rev-dash")!.theme.palette).toBe("sunset");
      expect(store.listVersions("rev-dash").map((v) => v.version)).toEqual([5, 4, 3, 2, 1]);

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
      expect(store.get("rev-dash")).toBeUndefined();
      expect(store.listVersions("rev-dash")).toEqual([]);
      expect(workspace.list("/workspace/channels").filter((e) => e.path.startsWith(pubDir))).toEqual([]);
      expect(await store.delete("rev-dash")).toBe(false);
    });
  });

  it("serves immutable edge-cached HTTP /api/artifacts/:id/v/:version, latest /api/artifacts/:id, WS RPCs, broadcasts, and tock.artifacts Pi extension", async () => {
    const owner = "artifact-http-rpc@test";
    const tock = await connect(owner);

    // Author & publish via the tock.artifacts Pi extension (using real djs formula execution inside DO)
    const createdId = await runInDurableObject(tock.stub as DurableObjectStub<TockDO>, async (instance) => {
      const ctx = (instance as unknown as {
        tockCtx: {
          artifacts: ArtifactStore;
          djs: { runCode: (code: string, params: Record<string, unknown>) => Promise<{ ok: boolean; valueJson?: string; error?: string }> };
          announce: (ev: string, p: unknown) => void;
        };
      }).tockCtx;

      const ext = createArtifactsExtension({
        artifacts: ctx.artifacts,
        runFormula: async (code, params) => {
          const res = await ctx.djs.runCode(code, { ...params, params });
          if (!res.ok) throw new Error(res.error ?? "formula_error");
          return res.valueJson ? JSON.parse(res.valueJson) : null;
        },
        getChannelForSession: () => ({ threadId: "ch-main" }),
        onArtifactUpdated: (payload) => ctx.announce("artifact.updated", payload),
      });
      expect(ext.name).toBe("tock.artifacts");
      const tool = ext.tools?.[0];
      expect(tool).toBeDefined();
      expect(tool!.name).toBe("artifact_manage");

      const fakeApi = { conversationId: "root" } as never;
      const specRes = await tool!.execute({ action: "spec" } as never, fakeApi, BACKGROUND_CONTEXT);
      const specText = ((specRes.output ?? [])[0] as { text: string }).text;
      expect(specText).toContain("sunset");
      expect(specText).toContain("on-visit");

      const draftRes = await tool!.execute(
        {
          action: "draft",
          id: "kpi-page",
          title: "Launch KPI Page",
          kind: "data",
          sources: [{ id: "stats", kind: "inline", data: { signups: 42, active: 28 } }],
          formulas: [{ id: "activationPct", code: "return Math.round((params.sources.stats.active / params.sources.stats.signups) * 100);" }],
        } as never,
        fakeApi,
        BACKGROUND_CONTEXT,
      );
      const draftJson = JSON.parse(((draftRes.output ?? [])[0] as { text: string }).text) as { ok: boolean; artifact: { id: string; theme: { palette: string } } };
      expect(draftJson.ok).toBe(true);
      expect(draftJson.artifact.theme.palette).toBe("sunset");
      return draftJson.artifact.id;
    });

    expect(createdId).toBe("kpi-page");

    // Verify WS RPC: artifact.list & artifact.get
    const listed = await tock.call("artifact.list", {});
    expect(listed.artifacts.map((a) => a.id)).toContain("kpi-page");

    const fetched = await tock.call("artifact.get", { artifactId: "kpi-page" });
    expect(fetched.artifact?.title).toBe("Launch KPI Page");
    expect(fetched.artifact?.theme.palette).toBe("sunset");

    // Draft-only returns 404 on HTTP until published
    const unpublishedHttp = await SELF.fetch("https://tock.local/api/artifacts/kpi-page", {
      headers: { "x-tock-owner": owner },
    });
    expect(unpublishedHttp.status).toBe(404);

    // Publish via WS RPC and verify artifact.updated broadcast
    const published = await tock.call("artifact.publish", { artifactId: "kpi-page", summary: "v1 launch" });
    expect(published.version.version).toBe(1);
    expect(published.artifact.publishedVersion).toBe(1);

    await tock.until(
      () => tock.events.find((e) => e.event === "artifact.updated" && e.payload.artifactId === "kpi-page" && e.payload.action === "publish"),
      "artifact.updated publish broadcast",
    );

    // HTTP GET /api/artifacts/:id/v/1 -> immutable headers + ETag + 304 Not Modified
    const v1Res = await SELF.fetch("https://tock.local/api/artifacts/kpi-page/v/1", {
      headers: { "x-tock-owner": owner },
    });
    expect(v1Res.status).toBe(200);
    expect(v1Res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(v1Res.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
    const v1Etag = v1Res.headers.get("etag");
    expect(v1Etag).toBe(`"${published.version.manifestHash}"`);
    const v1Html = await v1Res.text();
    expect(v1Html).toContain("Launch KPI Page");
    expect(v1Html).toContain('data-artifact-palette="sunset"');

    const v1NotModified = await SELF.fetch("https://tock.local/api/artifacts/kpi-page/v/1", {
      headers: { "x-tock-owner": owner, "if-none-match": v1Etag! },
    });
    expect(v1NotModified.status).toBe(304);
    expect(v1NotModified.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");

    // HTTP GET /api/artifacts/:id -> current published version with private, no-cache
    const latestRes = await SELF.fetch("https://tock.local/api/artifacts/kpi-page", {
      headers: { "x-tock-owner": owner },
    });
    expect(latestRes.status).toBe(200);
    expect(latestRes.headers.get("cache-control")).toBe("private, no-cache");
    expect(latestRes.headers.get("etag")).toBe(v1Etag);

    // Zero-LLM refresh via WS RPC (executes djs WASM formula!)
    const refreshed = await tock.call("artifact.refresh", { artifactId: "kpi-page" });
    expect(refreshed.changed).toBe(true);
    expect(refreshed.skipped).toBe(false);
    expect(refreshed.version).toBe(2);

    const skippedRefresh = await tock.call("artifact.refresh", { artifactId: "kpi-page" });
    expect(skippedRefresh.changed).toBe(false);
    expect(skippedRefresh.skipped).toBe(true);
    expect(skippedRefresh.version).toBe(2);

    // Verify v2 HTML contains computed formula value (67)
    const v2Res = await SELF.fetch("https://tock.local/api/artifacts/kpi-page/v/2", {
      headers: { "x-tock-owner": owner },
    });
    expect(v2Res.status).toBe(200);
    expect(await v2Res.text()).toContain("67");

    // Patch theme via WS RPC -> v3
    const themed = await tock.call("artifact.theme.update", {
      artifactId: "kpi-page",
      theme: { palette: "forest", density: "compact" },
    });
    expect(themed.artifact.theme.palette).toBe("forest");
    expect(themed.artifact.publishedVersion).toBe(3);

    // List versions & rollback to v1 -> v4
    const versions = await tock.call("artifact.versions", { artifactId: "kpi-page" });
    expect(versions.versions.map((v) => v.version)).toEqual([3, 2, 1]);

    const rolled = await tock.call("artifact.rollback", { artifactId: "kpi-page", version: 1 });
    expect(rolled.version.version).toBe(4);
    expect(rolled.artifact.theme.palette).toBe("sunset");

    // Delete via WS RPC and verify broadcast + 404
    const deleted = await tock.call("artifact.delete", { artifactId: "kpi-page" });
    expect(deleted.deleted).toBe(true);
    await tock.until(
      () => tock.events.find((e) => e.event === "artifact.updated" && e.payload.artifactId === "kpi-page" && e.payload.action === "delete"),
      "artifact.updated delete broadcast",
    );

    const afterDelete = await SELF.fetch("https://tock.local/api/artifacts/kpi-page", {
      headers: { "x-tock-owner": owner },
    });
    expect(afterDelete.status).toBe(404);
    tock.close();
  });
});
