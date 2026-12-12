import * as Effect from "effect/Effect";
import { env, runInDurableObject } from "cloudflare:test";
import { SELF } from "./support/self.js";
import { describe, expect, it } from "vitest";
import { domainOf, routinesOf } from "./support/domain.js";
import { freshGuards, workspaceOf } from "./support/domain.js";
import { codemode } from "./support/services.js";
import { classifyAppFailure, toolResultError } from "../src/mcp/policy.js";
import { isOfficialRegistryEndpoint, sameEndpoint } from "../src/mcp/catalog-shared.js";
import { clipToolResult, stableJson } from "../src/runtime/Guards.js";
import { normalizeWorkspacePath } from "../src/files/workspace-tree.js";
import { validatePipeline } from "../src/automation/Pipelines.js";
import { sha256Base64Url } from "../src/lib/crypto.js";
import type { WorkerEnv as Env } from "../src/worker-env.js";
import type { Memory } from "../src/memory/Memory.js";
import type { Threads } from "../src/channels/Threads.js";

const testEnv = env as unknown as Env;

describe("Coworkers port: Phases 1–5", () => {
  it("classifies MCP failures & tool errors", () => {
    expect(classifyAppFailure("401 Unauthorized")).toBe("auth");
    expect(classifyAppFailure("Token expired")).toBe("auth");
    expect(classifyAppFailure("ECONNREFUSED 127.0.0.1")).toBe("unreachable");
    expect(classifyAppFailure("Invalid parameter foo")).toBe("tool");

    expect(
      toolResultError({ isError: true, content: [{ type: "text", text: "rate limited" }] }),
    ).toBe("rate limited");
    expect(toolResultError({ content: [{ type: "text", text: "ok" }] })).toBeNull();

    expect(sameEndpoint("https://mcp.linear.app/mcp/", "https://mcp.linear.app/mcp")).toBe(true);
    expect(isOfficialRegistryEndpoint("com.stripe/mcp", "https://mcp.stripe.com/v1")).toBe(true);
    expect(isOfficialRegistryEndpoint("io.github.foo/bar", "https://foo.github.io/mcp")).toBe(
      false,
    );
  });

  it("enforces stableJson loop detection, turn-budget nudges, and tool result clipping", () => {
    expect(stableJson({ b: 2, a: 1 })).toBe(stableJson({ a: 1, b: 2 }));
    const guards = freshGuards({ maxConsecutiveIdentical: 2, maxSubrequestsPerSlice: 10 });
    expect(Effect.runSync(guards.checkLoop("s1", "fetch", { a: 1, b: 2 })).blocked).toBe(false);
    expect(Effect.runSync(guards.checkLoop("s1", "fetch", { b: 2, a: 1 })).blocked).toBe(false);
    expect(Effect.runSync(guards.checkLoop("s1", "fetch", { a: 1, b: 2 })).blocked).toBe(true);

    Effect.runSync(guards.startTurn("s1", 0));
    expect(Effect.runSync(guards.checkTurnNudge("s1", 30_000))).toBeNull();
    expect(Effect.runSync(guards.checkTurnNudge("s1", 65_000))?.kind).toBe("update");
    expect(Effect.runSync(guards.checkTurnNudge("s1", 70_000))).toBeNull();
    Effect.runSync(guards.noteSpoke("s1", 70_000));
    expect(Effect.runSync(guards.checkTurnNudge("s1", 185_000))?.kind).toBe("update");

    const clipped = clipToolResult("x".repeat(200), 50);
    expect(clipped).toContain("truncated 150 chars");
  });

  it("supports channel configuration, email alias routing, two-tier memory, and revisions", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("channels-mem@test"));
    await runInDurableObject(stub, async (instance) => {
      const { threads, memory } = instance as unknown as {
        threads: Threads["Service"];
        memory: Memory["Service"];
      };
      const domain = domainOf(instance);
      const chId = crypto.randomUUID();
      domain.runSync(threads.bind(chId, "sess-finance"));
      const cfg = domain.runSync(
        threads.configureChannel(chId, {
          brief: "Track quarterly budgets and invoices.",
          emailAlias: "finance",
          allowedMcp: ["stripe"],
        }),
      );
      expect(cfg.brief).toBe("Track quarterly budgets and invoices.");
      expect(cfg.emailAlias).toBe("finance");
      expect(cfg.allowedMcp).toEqual(["stripe"]);
      expect(domain.runSync(threads.findByEmailAlias("finance"))?.threadId).toBe(chId);

      const ch2 = crypto.randomUUID();
      domain.runSync(threads.bind(ch2, "sess-other"));
      expect(() =>
        domain.runSync(threads.configureChannel(ch2, { emailAlias: "finance" })),
      ).toThrow("email_alias_taken");

      domain.runSync(
        memory.applyBatch({
          coreContent: "Owner lives in SF.",
          channelId: chId,
          channelContent: "Q4 budget is $50k.",
          addItems: [
            { kind: "fact", content: "Prefers concise updates." },
            { kind: "decision", content: "Use Stripe for Q4 invoicing.", channelId: chId },
            { kind: "fact", content: "Unrelated ch2 secret project.", channelId: ch2 },
          ],
        }),
      );

      expect(domain.runSync(memory.getChannelMemory(chId)).content).toBe("Q4 budget is $50k.");

      const hits = domain.runSync(memory.search("Stripe Q4", 5, chId));
      expect(hits.some((h) => h.content.includes("Stripe for Q4"))).toBe(true);
      expect(hits.some((h) => h.channelId === ch2)).toBe(false);

      const ctx = domain.runSync(memory.renderStableContext(chId));
      expect(ctx).toContain("## Core Memory");
      expect(ctx).toContain("## Channel Memory");
      expect(ctx).toContain("Q4 budget is $50k.");

      domain.runSync(
        memory.applyBatch({ channelId: chId, channelContent: "Q4 budget revised to $60k." }),
      );
      const revs = domain.runSync(memory.listChannelRevisions(chId));
      expect(revs.length).toBeGreaterThanOrEqual(2);
      const restored = domain.runSync(
        memory.restoreChannelRevision(chId, revs[revs.length - 1]!.id),
      );
      expect(restored.restored).toBe(true);
      expect(domain.runSync(memory.getChannelMemory(chId)).content).toBe("Q4 budget is $50k.");
    });
  });

  it("validates channel pipelines, tracks routine runs, and runs /workspace FS in djs codemode", async () => {
    expect(() =>
      validatePipeline({ name: "Bad", steps: [{ kind: "approval", note: "nope" }] }, () => true),
    ).toThrow("pipeline_first_step_must_be_channel");

    expect(() => normalizeWorkspacePath("/workspace/../etc/passwd")).toThrow(
      "workspace_path_invalid",
    );

    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("ws-routines@test"));
    await runInDurableObject(stub, async (instance) => {
      const routines = routinesOf(instance);
      const workspace = workspaceOf(instance);
      workspace.write("/workspace/scripts/check.ts", "return { ok: true, count: 42 };");
      expect(workspace.readScript("check")).toContain("count: 42");
      workspace.edit("/workspace/scripts/check.ts", "42", "99");
      expect(workspace.read("/workspace/scripts/check.ts")).toContain("99");
      expect(workspace.glob("scripts/*.ts").map((f) => f.path)).toEqual([
        "/workspace/scripts/check.ts",
      ]);

      const r = await routines.upsert({
        name: "Watcher",
        schedule: "0 * * * *",
        scheduleType: "cron",
        prompt: "Report change",
        checkScript: null,
        quietIfUnchanged: true,
        enabled: true,
        watchKind: "script",
        watchTarget: "check",
      });
      const runId = routines.startRun(r.id);
      expect(routines.hasActiveRun(r.id)).toBe(true);
      routines.finishRun(runId, { status: "done", changed: true, wokeModel: true });
      expect(routines.hasActiveRun(r.id)).toBe(false);
      expect(routines.listRuns(r.id)[0]?.status).toBe("done");
    });

    const runRes = await codemode(
      stub,
      `await kiko.fsWrite("/workspace/notes/hello.txt", "world"); return await kiko.fsRead("/workspace/notes/hello.txt");`,
    );
    expect(runRes.ok).toBe(true);
    expect(runRes.valueJson).toBe(JSON.stringify("world"));
  });

  it("serves OAuth 2.1 + PKCE and scoped /mcp JSON-RPC inside TockDO", async () => {
    const metaRes = await SELF.fetch("https://kiko.local/.well-known/oauth-authorization-server");
    expect(metaRes.status).toBe(200);
    const meta = (await metaRes.json()) as { token_endpoint: string };
    expect(meta.token_endpoint).toBe("https://kiko.local/oauth/token");

    const regRes = await SELF.fetch("https://kiko.local/oauth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_name: "Test Agent",
        redirect_uris: ["https://client.example/cb"],
      }),
    });
    expect(regRes.status).toBe(201);
    const { client_id } = (await regRes.json()) as { client_id: string };

    const verifier = "test-pkce-verifier-string-0123456789";
    const challenge = await sha256Base64Url(verifier);
    // The consent page mints the CSRF token the approving POST must carry.
    const consentHtml = await (
      await SELF.fetch(
        `https://kiko.local/oauth/authorize?client_id=${encodeURIComponent(client_id)}&redirect_uri=${encodeURIComponent("https://client.example/cb")}&code_challenge=${encodeURIComponent(challenge)}&scope=read&state=xyz`,
        { headers: { "x-kiko-owner": "mcp-inbound@test" } },
      )
    ).text();
    const form = new FormData();
    form.set("csrf_token", /name="csrf_token" value="([^"]+)"/.exec(consentHtml)?.[1] ?? "");
    form.set("client_id", client_id);
    form.set("redirect_uri", "https://client.example/cb");
    form.set("state", "xyz");
    form.set("code_challenge", challenge);
    form.set("scope", "read");
    form.set("decision", "approve");

    const authRes = await SELF.fetch("https://kiko.local/oauth/authorize", {
      method: "POST",
      headers: { "x-kiko-owner": "mcp-inbound@test" },
      body: form,
      redirect: "manual",
    });
    expect(authRes.status).toBe(302);
    const loc = new URL(authRes.headers.get("location")!);
    const code = loc.searchParams.get("code")!;
    expect(code).toBeTruthy();

    const tokRes = await SELF.fetch("https://kiko.local/oauth/token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        grant_type: "authorization_code",
        code,
        client_id,
        redirect_uri: "https://client.example/cb",
        code_verifier: verifier,
      }),
    });
    expect(tokRes.status).toBe(200);
    const { access_token } = (await tokRes.json()) as { access_token: string };

    const listRes = await SELF.fetch("https://kiko.local/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${access_token}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as { result: { tools: Array<{ name: string }> } };
    const toolNames = listBody.result.tools.map((t) => t.name);
    expect(toolNames).toContain("list_channels");
    expect(toolNames).toContain("search_memory");
    expect(toolNames).not.toContain("send_channel_message");

    const callRes = await SELF.fetch("https://kiko.local/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${access_token}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "list_channels", arguments: {} },
      }),
    });
    expect(callRes.status).toBe(200);
    const callBody = (await callRes.json()) as { result: { content: Array<{ text: string }> } };
    expect(JSON.parse(callBody.result.content[0]!.text)).toBeInstanceOf(Array);
  });
});
