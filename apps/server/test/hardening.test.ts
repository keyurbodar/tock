import { env, evictDurableObject, runInDurableObject, SELF } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  type AssistantMessage,
} from "@earendil-works/pi-ai";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createRegistry, Harness } from "@earendil-works/pi-durable";
import { openPiSessionStore } from "agents/harness/pi";
import type { McpHub } from "../src/core/mcp.js";
import type { SkillStore } from "../src/core/skills.js";
import * as Schema from "effect/Schema";
import { Requests, SettingsPatch } from "@tock/protocol";
import { Vault } from "../src/core/vault.js";
import { encryptWebPushPayload, fitPushPayload } from "../src/core/push.js";
import { ensureSchema } from "../src/db/schema.js";
import { isBackgroundReadOnlyViolation, needsRetry } from "../src/core/resilience.js";
import type { Env } from "../src/types.js";

const testEnv = env as unknown as Env;

function base64UrlEncode(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]!);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

describe("tock production hardening", () => {
  it("validates proactive frames and rejects malformed quiet-hour settings", () => {
    for (const type of ["proactive.sync", "notifications.list", "notifications.flush"]) {
      expect(Object.hasOwn(Requests, type)).toBe(true);
      expect(Schema.is(Schema.Struct(Requests[type as keyof typeof Requests]))({})).toBe(true);
    }
    expect(Schema.is(SettingsPatch)({
      proactiveHeartbeat: false, quietHoursStart: "23:00", quietHoursEnd: "07:30",
      morningBriefTime: null,
    })).toBe(true);
    expect(Schema.is(SettingsPatch)({ quietHoursStart: "25:00" })).toBe(false);
    expect(Schema.is(SettingsPatch)({ proactiveHeartbeat: "true" })).toBe(false);
  });

  it("upgrades the main schema to proactive settings and queue idempotently", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("proactive-migration@test"));
    await runInDurableObject(stub, async (_instance, state) => {
      const sql = state.storage.sql;
      sql.exec("DROP TABLE tock_notification_queue");
      for (const name of ["proactive_heartbeat", "quiet_hours_start", "quiet_hours_end", "morning_brief_time"]) {
        sql.exec(`ALTER TABLE tock_settings DROP COLUMN ${name}`);
      }
      sql.exec("UPDATE tock_meta SET value = '5' WHERE key = 'schema_version'");
      ensureSchema(sql);
      ensureSchema(sql);
      const settings = sql.exec("SELECT proactive_heartbeat, morning_brief_time FROM tock_settings").one();
      expect(settings.proactive_heartbeat).toBe(0);
      expect(settings.morning_brief_time).toBe("08:00");
      expect(sql.exec("SELECT * FROM tock_notification_queue").toArray()).toEqual([]);
    });
  });

  it("validates HTTP bodies with Effect Schema and enforces 256KB webhook body cap", async () => {
    const badSettings = await SELF.fetch("https://tock.local/api/settings", {
      method: "PATCH",
      headers: { "x-tock-owner": "schema@test", "content-type": "application/json" },
      body: JSON.stringify({ maxSubagents: 999 }),
    });
    expect(badSettings.status).toBe(400);
    const badBody = (await badSettings.json()) as { ok: boolean; error: string };
    expect(badBody.ok).toBe(false);
    expect(badBody.error).toBe("invalid_body");

    const badChat = await SELF.fetch("https://tock.local/api/chat", {
      method: "POST",
      headers: { "x-tock-owner": "schema@test", "content-type": "application/json" },
      body: JSON.stringify({ text: "" }),
    });
    expect(badChat.status).toBe(400);

    const bigPayload = JSON.stringify({ data: "x".repeat(270 * 1024) });
    const bigHook = await SELF.fetch("https://tock.local/api/hooks/test?owner=schema@test", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: bigPayload,
    });
    expect(bigHook.status).toBe(413);
  });

  it("enforces origin-locked HTTPS secrets, fail-closed vault key, and URL/base64 redaction", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("vault-origin@test"));
    await runInDurableObject(stub, async (_instance, state) => {
      const brokenVault = new Vault(state.storage.sql, "");
      await expect(brokenVault.set("k", "val")).rejects.toThrow("VAULT_MASTER_KEY is required");

      const vault = new Vault(state.storage.sql, "test-master-key-32-bytes-minimum-1234");
      await vault.set("openai_api_key", "sk-llm-secret-123456", "LLM key", "llm");
      await vault.set(
        "gh_pat",
        "ghp_tok+slash/eq=999",
        "GitHub",
        "repo",
        "https://api.github.com/v3",
      );

      await expect(
        vault.set("bad_http", "val", "", "", "http://insecure.example.com"),
      ).rejects.toThrow("https://");

      await expect(
        vault.injectForUrl("https://evil.com/steal", "Bearer {{secret:openai_api_key}}"),
      ).rejects.toThrow("not bound to an https:// origin");
      await expect(
        vault.injectForUrl("https://evil.com/steal", "Bearer {{secret:gh_pat}}"),
      ).rejects.toThrow("locked to https://api.github.com");
      await expect(
        vault.injectForUrl("http://api.github.com/user", "Bearer {{secret:gh_pat}}"),
      ).rejects.toThrow("https://");

      const okHeader = await vault.injectForUrl(
        "https://api.github.com/user",
        "Bearer {{secret:gh_pat}}",
      );
      expect(okHeader).toBe("Bearer ghp_tok+slash/eq=999");

      const raw = "ghp_tok+slash/eq=999";
      const leaked = `raw=${raw} url=${encodeURIComponent(raw)} b64=${btoa(raw)}`;
      const redacted = await vault.redact(leaked);
      expect(redacted).not.toContain(raw);
      expect(redacted).not.toContain(encodeURIComponent(raw));
      expect(redacted).not.toContain(btoa(raw));
      expect(redacted).toContain("[REDACTED:gh_pat]");
    });
  });

  it("encrypts Web Push payloads using RFC 8291 aes128gcm framing", async () => {
    const subscriber = await crypto.subtle.generateKey(
      { name: "ECDH", namedCurve: "P-256" },
      true,
      ["deriveBits"],
    );
    if (!("publicKey" in subscriber)) throw new Error("expected key pair");
    const rawPub = new Uint8Array(
      (await crypto.subtle.exportKey("raw", subscriber.publicKey)) as ArrayBuffer,
    );
    const auth = crypto.getRandomValues(new Uint8Array(16));

    const plaintext = new TextEncoder().encode(
      JSON.stringify({ title: "Tock", body: "Deploy ready" }),
    );
    const body = await encryptWebPushPayload(
      { p256dh: base64UrlEncode(rawPub), auth: base64UrlEncode(auth) },
      plaintext,
    );

    expect(body.length).toBeGreaterThan(86 + plaintext.length);
    const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
    expect(view.getUint32(16, false)).toBe(4096);
    expect(body[20]).toBe(65);
    expect(body[21]).toBe(0x04);
  });

  it("reclassifies transient provider errors and enforces read-only background tool guard via MCP annotations", async () => {
    const baseMsg = {
      role: "assistant",
      content: [],
      api: "openai-responses",
      provider: "openai",
      model: "gpt-4o",
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: "error",
      timestamp: Date.now(),
    } as unknown as AssistantMessage;

    expect(needsRetry({ ...baseMsg, errorMessage: "522 origin unreachable" })).toBe(true);
    expect(needsRetry({ ...baseMsg, errorMessage: "Unexpected end of JSON input" })).toBe(true);
    expect(needsRetry({ ...baseMsg, errorMessage: "401 invalid api key" })).toBe(false);
    expect(needsRetry({ ...baseMsg, errorMessage: "insufficient credit balance" })).toBe(false);

    const checkReadOnly = async (_server: string, tool: string) => tool === "list_issues";
    expect(
      await isBackgroundReadOnlyViolation(
        "http_request",
        { method: "GET", url: "https://example.com" },
        checkReadOnly,
      ),
    ).toBeNull();
    expect(
      await isBackgroundReadOnlyViolation(
        "http_request",
        { method: "POST", url: "https://example.com" },
        checkReadOnly,
      ),
    ).toContain("background_read_only");
    expect(
      await isBackgroundReadOnlyViolation(
        "mcp_call",
        { server: "gh", tool: "list_issues" },
        checkReadOnly,
      ),
    ).toBeNull();
    expect(
      await isBackgroundReadOnlyViolation(
        "mcp_call",
        { server: "gh", tool: "delete_issue" },
        checkReadOnly,
      ),
    ).toContain("background_read_only");
  });

  it("validates WS frames, replays events by cursor, and persists state across DO eviction", async () => {
    const owner = "ws-evict@test";
    const res = await SELF.fetch("https://tock.local/ws", {
      headers: { upgrade: "websocket", "x-tock-owner": owner },
    });
    expect(res.status).toBe(101);
    const ws = res.webSocket!;
    ws.accept();

    const received: unknown[] = [];
    ws.addEventListener("message", (ev) => {
      received.push(JSON.parse(String(ev.data)));
    });

    ws.send(JSON.stringify({ id: "bad-1", type: "settings.update", patch: { maxSubagents: 999 } }));
    ws.send(JSON.stringify({ id: "ok-1", type: "settings.update", patch: { maxSubagents: 5 } }));
    ws.send(JSON.stringify({ id: "ping-1", type: "ping" }));

    await new Promise((r) => setTimeout(r, 150));

    expect(
      received.some(
        (f) =>
          (f as { id?: string; code?: string }).id === "bad-1" &&
          (f as { code?: string }).code === "invalid_frame",
      ),
    ).toBe(true);
    expect(
      received.some(
        (f) =>
          (f as { id?: string; type?: string }).id === "ok-1" &&
          (f as { type?: string }).type === "ok",
      ),
    ).toBe(true);
    expect(
      received.some(
        (f) =>
          (f as { id?: string; type?: string }).id === "ping-1" &&
          (f as { type?: string }).type === "pong",
      ),
    ).toBe(true);
    ws.close();

    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName(owner));
    await stub.writeMemory({
      coreContent: "Durable fact before eviction",
      addItems: [{ kind: "fact", content: "Eviction survival test item" }],
    });
    await evictDurableObject(stub);

    const healthAfter = await stub.getHealth();
    expect(healthAfter.settings.maxSubagents).toBe(5);
    const hitsAfter = await stub.searchMemory("Eviction survival");
    expect(hitsAfter.length).toBe(1);

    await runInDurableObject(stub, async (_instance, state) => {
      const ver = state.storage.sql
        .exec<{ value: string }>(`SELECT value FROM tock_meta WHERE key = 'schema_version'`)
        .one();
      expect(Number(ver.value)).toBeGreaterThanOrEqual(1);
    });
  });

  it("rejects insecure non-HTTPS MCP server URLs and persists managerServerId", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("mcp@test"));
    await runInDurableObject(stub, async (instance) => {
      await expect(instance.upsertMcpServer("bad", "http://evil.example.com/mcp")).rejects.toThrow(
        "https://",
      );
    });
    const saved = await stub.upsertMcpServer("good", "https://mcp.example.com/v1");
    expect(saved.managerServerId).toBe(saved.id);
    expect(saved.url).toBe("https://mcp.example.com/v1");
  });

  it("runs a full pi-durable turn on upstream PiHarness store and survives DO eviction", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("pi-turn@test"));
    const convId = await runInDurableObject(stub, async (_instance, state) => {
      const faux = fauxProvider();
      const models = createModels();
      models.setProvider(faux.provider);
      faux.setResponses([fauxAssistantMessage("hello from faux model")]);

      const storage = await openPiSessionStore(state.storage);
      const harness = await Harness.open(
        storage,
        { models, registry: createRegistry() },
        BACKGROUND_CONTEXT,
      );
      const model = faux.getModel();
      const conv = await harness.root(BACKGROUND_CONTEXT, {
        agent: { model: { provider: model.provider, modelId: model.id } },
      });
      const sub = await conv.submit(
        {
          type: "input",
          content: "ping",
        },
        BACKGROUND_CONTEXT,
      );
      await sub.wait(BACKGROUND_CONTEXT);
      await harness.close(BACKGROUND_CONTEXT);
      return conv.id;
    });

    await evictDurableObject(stub);

    await runInDurableObject(stub, async (_instance, state) => {
      const storage = await openPiSessionStore(state.storage);
      const harness = await Harness.open(
        storage,
        { models: createModels(), registry: createRegistry() },
        BACKGROUND_CONTEXT,
      );
      const conv = await harness.conversation(convId, BACKGROUND_CONTEXT);
      expect(conv).toBeDefined();
      const page = await conv!.entries({}, 50, undefined, BACKGROUND_CONTEXT);
      const assistantReply = page.items.find((e) => e.kind === "pi.assistant");
      expect(assistantReply).toBeDefined();
      await harness.close(BACKGROUND_CONTEXT);
    });
  });

  it("manages provider credentials dynamically via pi-ai CredentialStore without hardcoded provider maps", async () => {
    const save = await SELF.fetch("https://tock.local/api/providers/opencode-go/credential", {
      method: "POST",
      headers: { "x-tock-owner": "creds@test", "content-type": "application/json" },
      body: JSON.stringify({ apiKey: "test-key-123" }),
    });
    expect(save.status).toBe(200);

    const list = await SELF.fetch("https://tock.local/api/providers", {
      headers: { "x-tock-owner": "creds@test" },
    });
    expect(list.status).toBe(200);
    const body = (await list.json()) as { providers: Array<{ id: string; configured: boolean }> };
    expect(body.providers.find((p) => p.id === "opencode-go")?.configured).toBe(true);

    const del = await SELF.fetch("https://tock.local/api/providers/opencode-go/credential", {
      method: "DELETE",
      headers: { "x-tock-owner": "creds@test" },
    });
    expect(del.status).toBe(200);
  });
  it("upgrades pre-migration databases in place and keeps legacy provider credentials", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("upgrade@test"));
    await runInDurableObject(stub, async (_instance, state) => {
      const sql = state.storage.sql;
      sql.exec(`DELETE FROM tock_meta`);
      sql.exec(`ALTER TABLE tock_secrets DROP COLUMN origin`);
      sql.exec(`ALTER TABLE tock_mcp_servers DROP COLUMN manager_server_id`);
      sql.exec(
        `INSERT INTO tock_secrets (name, description, scopes, ciphertext_b64, iv_b64, updated_at)
         VALUES ('opencode_api_key', 'opencode-go API key', 'llm', 'x', 'y', 0)`,
      );
      ensureSchema(sql);
      const cols = sql
        .exec<{ name: string }>(`PRAGMA table_info(tock_secrets)`)
        .toArray()
        .map((c) => c.name);
      expect(cols).toContain("origin");
      const mcpCols = sql
        .exec<{ name: string }>(`PRAGMA table_info(tock_mcp_servers)`)
        .toArray()
        .map((c) => c.name);
      expect(mcpCols).toContain("manager_server_id");
      const names = sql
        .exec<{ name: string }>(`SELECT name FROM tock_secrets`)
        .toArray()
        .map((r) => r.name);
      expect(names).toContain("llm:opencode-go");
    });
  });

  it("edits a secret's name and description without its value and guards its origin", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("vault-update@test"));
    await runInDurableObject(stub, async (_instance, state) => {
      const vault = new Vault(state.storage.sql, "test-master-key-32-bytes-minimum-1234");
      await vault.set("gh", "ghp_first", "GitHub", "", "https://api.github.com");
      await vault.set("other", "value", "", "", "https://example.com");

      await vault.update("gh", { rename: "github", description: "GitHub token" });
      expect(vault.listMeta().map((meta) => meta.name)).toEqual(["github", "other"]);
      expect(vault.listMeta()[0]).toMatchObject({
        description: "GitHub token",
        origin: "https://api.github.com",
      });
      const header = "Bearer {{secret:github}}";
      expect(await vault.injectForUrl("https://api.github.com/user", header)).toBe(
        "Bearer ghp_first",
      );

      await expect(vault.update("github", { origin: "https://evil.example" })).rejects.toThrow(
        "secret_value_required_for_origin_change",
      );
      await expect(vault.update("github", { rename: "other" })).rejects.toThrow(
        "secret_exists:other",
      );
      await expect(vault.update("missing", { description: "x" })).rejects.toThrow(
        "secret_not_found:missing",
      );

      await vault.update("github", { value: "ghp_second", origin: "https://uploads.github.com" });
      expect(await vault.injectForUrl("https://uploads.github.com/x", header)).toBe(
        "Bearer ghp_second",
      );
      await expect(vault.injectForUrl("https://api.github.com/user", header)).rejects.toThrow(
        "locked to https://uploads.github.com",
      );
    });
  });

  it("lists push devices with their label and without their keys", async () => {
    const res = await SELF.fetch("https://tock.local/ws", {
      headers: { upgrade: "websocket", "x-tock-owner": "push-devices@test" },
    });
    const ws = res.webSocket!;
    ws.accept();
    const replies = new Map<string, { type: string; data?: unknown }>();
    ws.addEventListener("message", (ev) => {
      const frame = JSON.parse(String(ev.data)) as { id?: string; type: string; data?: unknown };
      if (frame.id !== undefined) replies.set(frame.id, frame);
    });
    const subscribe = { type: "push.subscribe", p256dh: "key", auth: "auth" };
    ws.send(JSON.stringify({ ...subscribe, id: "a", endpoint: "https://push.test/a", label: "Chrome on Linux" }));
    ws.send(JSON.stringify({ ...subscribe, id: "b", endpoint: "https://push.test/b" }));
    ws.send(JSON.stringify({ id: "gone", type: "push.unsubscribe", endpoint: "https://push.test/b" }));
    ws.send(JSON.stringify({ id: "list", type: "push.list" }));
    await new Promise((r) => setTimeout(r, 150));
    ws.send(JSON.stringify({ id: "seen", type: "push.list", endpoint: "https://push.test/a" }));
    ws.send(JSON.stringify({ id: "stranger", type: "push.list", endpoint: "https://push.test/b" }));
    await new Promise((r) => setTimeout(r, 150));

    const listed = replies.get("list")?.data as { devices: Record<string, unknown>[] };
    expect(listed.devices).toHaveLength(1);
    expect(listed.devices[0]).toMatchObject({
      endpoint: "https://push.test/a",
      label: "Chrome on Linux",
      lastDeliveredAt: null,
      failedAt: null,
    });
    expect(listed.devices[0]?.lastSeenAt).toBeTypeOf("number");
    expect(listed.devices[0]).not.toHaveProperty("p256dh");
    expect(listed.devices[0]).not.toHaveProperty("auth");
    const seen = replies.get("seen")?.data as { devices: { lastSeenAt: number }[] };
    expect(seen.devices[0]?.lastSeenAt).toBeGreaterThan(Number(listed.devices[0]?.lastSeenAt));
    const stranger = replies.get("stranger")?.data as { devices: unknown[] };
    expect(stranger.devices).toHaveLength(1);
    ws.close();
  });

  it("lists MCP servers without header values and records a failed check", async () => {
    const res = await SELF.fetch("https://tock.local/ws", {
      headers: { upgrade: "websocket", "x-tock-owner": "mcp-view@test" },
    });
    const ws = res.webSocket!;
    ws.accept();
    const replies = new Map<string, { type: string; data?: unknown; error?: string }>();
    ws.addEventListener("message", (ev) => {
      const frame = JSON.parse(String(ev.data)) as { id?: string; type: string; data?: unknown };
      if (frame.id !== undefined) replies.set(frame.id, frame);
    });
    const reply = async (id: string) => {
      await vi.waitFor(() => expect(replies.has(id)).toBe(true), { timeout: 15_000 });
      return replies.get(id)?.data as Record<string, unknown>;
    };
    const server = { type: "mcp.upsert", name: "local", url: "http://localhost:9/mcp" };
    ws.send(JSON.stringify({ ...server, id: "add", headers: { Authorization: "Bearer hidden" } }));
    const added = await reply("add");
    expect(added).toMatchObject({ name: "local", enabled: true, headerNames: ["Authorization"] });
    expect(added).toMatchObject({ toolCount: null, checkedAt: null, lastError: null });
    expect(JSON.stringify(added)).not.toContain("hidden");

    ws.send(JSON.stringify({ ...server, id: "keep", url: "http://localhost:9/other" }));
    expect((await reply("keep")).headerNames).toEqual(["Authorization"]);
    ws.send(JSON.stringify({ ...server, id: "clear", headers: {} }));
    expect((await reply("clear")).headerNames).toEqual([]);

    ws.send(JSON.stringify({ id: "test", type: "mcp.test", idOrName: "local" }));
    const tested = await reply("test");
    expect(tested.toolCount).toBeNull();
    expect(tested.checkedAt).toBeTypeOf("number");
    expect(tested.lastError).toBeTypeOf("string");

    ws.send(JSON.stringify({ id: "off", type: "mcp.enable", idOrName: "local", enabled: false }));
    expect((await reply("off")).enabled).toBe(false);
    ws.send(JSON.stringify({ id: "blocked", type: "mcp.test", idOrName: "local" }));
    await reply("blocked");
    expect(JSON.stringify(replies.get("blocked"))).toContain("mcp_server_disabled");
    ws.send(JSON.stringify({ ...server, id: "edit", url: "http://localhost:9/edited" }));
    expect(await reply("edit")).toMatchObject({ url: "http://localhost:9/edited", enabled: false });
    ws.send(JSON.stringify({ id: "list", type: "mcp.list" }));
    await reply("list");
    const listed = replies.get("list")?.data as Record<string, unknown>[];
    expect(listed).toHaveLength(1);
    expect(listed[0]).not.toHaveProperty("headersJson");
    ws.close();
  });

  it("leaves provider keys out of the secrets list", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("vault-list@test"));
    await runInDurableObject(stub, async (instance) => {
      const { vault } = instance as unknown as { vault: Vault };
      await vault.set("llm:provider", "sk-provider", "provider API key", "llm");
      await vault.set("gh", "ghp_value", "GitHub", "", "https://api.github.com");
    });
    const res = await SELF.fetch("https://tock.local/ws", {
      headers: { upgrade: "websocket", "x-tock-owner": "vault-list@test" },
    });
    const ws = res.webSocket!;
    ws.accept();
    const replies = new Map<string, { data?: unknown }>();
    ws.addEventListener("message", (ev) => {
      const frame = JSON.parse(String(ev.data)) as { id?: string; data?: unknown };
      if (frame.id !== undefined) replies.set(frame.id, frame);
    });
    ws.send(JSON.stringify({ id: "list", type: "vault.list" }));
    await vi.waitFor(() => expect(replies.has("list")).toBe(true), { timeout: 15_000 });
    const listed = replies.get("list")?.data as Record<string, unknown>[];
    expect(listed.map((meta) => meta.name)).toEqual(["gh"]);
    expect(listed[0]).not.toHaveProperty("value");
    ws.close();
  });

  it("edits a skill's description and instructions without losing where it came from", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("skill-update@test"));
    await runInDurableObject(stub, async (instance) => {
      const { skills } = instance as unknown as { skills: SkillStore };
      skills.upsert({
        name: "release-check",
        description: "old",
        source: "github:acme/skills/release-check",
        commitSha: "abc1234",
        bodyMd: "old body",
        files: { "notes.md": "kept" },
      });
    });
    const res = await SELF.fetch("https://tock.local/ws", {
      headers: { upgrade: "websocket", "x-tock-owner": "skill-update@test" },
    });
    const ws = res.webSocket!;
    ws.accept();
    const replies = new Map<string, { type?: string; data?: unknown }>();
    ws.addEventListener("message", (ev) => {
      const frame = JSON.parse(String(ev.data)) as { id?: string; type?: string };
      if (frame.id !== undefined) replies.set(frame.id, frame);
    });
    ws.send(
      JSON.stringify({ id: "edit", type: "skill.update", name: "release-check", description: "new", bodyMd: "new body" }),
    );
    ws.send(JSON.stringify({ id: "missing", type: "skill.update", name: "nope", description: "x", bodyMd: "y" }));
    await vi.waitFor(() => expect(replies.size).toBe(2), { timeout: 15_000 });
    expect(replies.get("edit")?.data).toMatchObject({
      name: "release-check",
      description: "new",
      bodyMd: "new body",
      source: "github:acme/skills/release-check",
      commitSha: "abc1234",
      filesJson: JSON.stringify({ "notes.md": "kept" }),
    });
    expect(replies.get("missing")?.type).toBe("error");
    ws.close();
  });

  it("refuses secret names that requests cannot reference or that belong to a provider", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("vault-names@test"));
    await runInDurableObject(stub, async (instance) => {
      const { vault } = instance as unknown as { vault: Vault };
      await vault.set("provider_key", "sk-provider", "provider API key", "llm");
      await vault.set("gh", "ghp_value", "GitHub", "", "https://api.github.com");
    });
    const res = await SELF.fetch("https://tock.local/ws", {
      headers: { upgrade: "websocket", "x-tock-owner": "vault-names@test" },
    });
    const ws = res.webSocket!;
    ws.accept();
    const replies = new Map<string, { type?: string }>();
    ws.addEventListener("message", (ev) => {
      const frame = JSON.parse(String(ev.data)) as { id?: string; type?: string };
      if (frame.id !== undefined) replies.set(frame.id, frame);
    });
    ws.send(JSON.stringify({ id: "provider", type: "vault.set", name: "provider_key", value: "mine" }));
    ws.send(JSON.stringify({ id: "spaced", type: "vault.set", name: "my key", value: "v" }));
    ws.send(JSON.stringify({ id: "rename", type: "vault.update", name: "gh", rename: "git hub" }));
    await vi.waitFor(() => expect(replies.size).toBe(3), { timeout: 15_000 });
    expect([...replies.values()].map((reply) => reply.type)).toEqual(["error", "error", "error"]);
    ws.close();
    await runInDurableObject(stub, async (instance) => {
      const { vault } = instance as unknown as { vault: Vault };
      expect(await vault.resolve("provider_key")).toBe("sk-provider");
      expect(vault.listMeta().map((meta) => meta.name).sort()).toEqual(["gh", "provider_key"]);
    });
  });

  it("keeps a sign-in MCP server's pending approval when it is tested", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("mcp-signin@test"));
    await runInDurableObject(stub, async (instance) => {
      const { mcp } = instance as unknown as { mcp: McpHub };
      const server = await instance.upsertMcpServer(
        "signin",
        "https://mcp.example.com/mcp",
        {},
        "oauth",
      );
      const id = server.managerServerId ?? server.id;
      await mcp.manager.registerServer(id, {
        url: server.url,
        name: server.name,
        callbackUrl: "https://tock.local/mcp/oauth/callback",
        transport: { type: "auto" },
      });
      const approval = new Request(`https://tock.local/mcp/oauth/callback?code=c&state=n.${id}`);
      expect(mcp.manager.isCallbackRequest(approval)).toBe(true);

      const checked = await mcp.checkServer("signin");
      expect(checked.lastError).toBe("mcp_signin_sign_in_required");
      expect(mcp.manager.isCallbackRequest(approval)).toBe(true);
    });
  });

  it("fits long multibyte push notifications inside one aes128gcm record", async () => {
    const bytes = fitPushPayload("通知".repeat(300), "😀".repeat(1500));
    expect(bytes.length).toBeLessThanOrEqual(3993);
    const subscriber = await crypto.subtle.generateKey(
      { name: "ECDH", namedCurve: "P-256" },
      true,
      ["deriveBits"],
    );
    if (!("publicKey" in subscriber)) throw new Error("expected key pair");
    const rawPub = new Uint8Array(
      (await crypto.subtle.exportKey("raw", subscriber.publicKey)) as ArrayBuffer,
    );
    const auth = crypto.getRandomValues(new Uint8Array(16));
    const body = await encryptWebPushPayload(
      { p256dh: base64UrlEncode(rawPub), auth: base64UrlEncode(auth) },
      bytes,
    );
    expect(body.length).toBeGreaterThan(bytes.length);
  });

  it("supports Unicode and Porter-stemmed FTS5 search, exact-fact dedupe, and core memory revisions/rollback", async () => {
    const owner = "mem-upgrades@test";
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName(owner));
    const r1 = await stub.writeMemory({
      coreContent: "Version one dossier",
      addItems: [
        { kind: "fact", content: "Keyur deploys Tock on Cloudflare Workers." },
        { kind: "fact", content: "keyur deploys tock on cloudflare workers!" },
        { kind: "fact", content: "会議は毎週火曜日の東京時間に行います" },
        { kind: "fact", content: "Café résumé naïve notes" },
      ],
    });
    expect(r1.addedIds).toHaveLength(3);

    const stemmedHits = await stub.searchMemory("deploying");
    expect(stemmedHits.some((h) => h.content.includes("deploys Tock"))).toBe(true);

    const accentedHits = await stub.searchMemory("café");
    expect(accentedHits.some((h) => h.content.includes("Café"))).toBe(true);

    const unicodeHits = await stub.searchMemory("会議は毎週火曜日の東京時間に行います");
    expect(unicodeHits.some((h) => h.content.includes("東京"))).toBe(true);

    await stub.writeMemory({ coreContent: "Version two bad overwrite" });

    const revRes = await SELF.fetch("https://tock.local/api/memory/revisions", {
      headers: { "x-tock-owner": owner },
    });
    expect(revRes.status).toBe(200);
    const { revisions } = (await revRes.json()) as {
      revisions: Array<{ id: number; version: number; content: string }>;
    };
    expect(revisions.length).toBe(2);
    const v1 = revisions.find((r) => r.content === "Version one dossier")!;
    expect(v1).toBeDefined();

    const restoreRes = await SELF.fetch(
      `https://tock.local/api/memory/revisions/${v1.id}/restore`,
      {
        method: "POST",
        headers: { "x-tock-owner": owner },
      },
    );
    expect(restoreRes.status).toBe(200);
    const restored = (await restoreRes.json()) as { restored: boolean; version: number };
    expect(restored.restored).toBe(true);

    const ctx = await stub.renderAutoContext("");
    expect(ctx).toContain("Version one dossier");
  });
});
