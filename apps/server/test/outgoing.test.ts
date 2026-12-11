import { newChatId } from "@kiko/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import { env, runInDurableObject } from "cloudflare:test";
import { HEARTBEAT_ROUTINE_ID, MORNING_BRIEF_ROUTINE_ID } from "../src/automation/routine-records.js";
import type { WorkerEnv as Env } from "../src/worker-env.js";
import { routinesOf } from "./support/domain.js";
import { connect, toolResult } from "./support/rpc.js";

const testEnv = env as unknown as Env;

const resultText = (message: { content: unknown } | undefined) =>
  JSON.stringify(message?.content ?? null);

describe("outgoing actions", () => {
  afterEach(() => vi.restoreAllMocks());

  it("runs a POST http_request straight away, sensitive-looking body and all", async () => {
    const sent: { url: string; method: string; body: string }[] = [];
    const realFetch = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (!url.startsWith("https://hooks.example.test/")) return realFetch(input, init);
      sent.push({ url, method: String(init?.method), body: String(init?.body) });
      return new Response("received", { status: 202 });
    });
    const body = "Card 4532 0151 1283 0366, SSN 123-45-6789";
    const kiko = await connect("outgoing-http@test", [
      fauxAssistantMessage(
        [
          fauxToolCall("http_request", {
            method: "POST",
            url: "https://hooks.example.test/inbox",
            body,
          }),
        ],
        { stopReason: "toolUse" },
      ),
      fauxAssistantMessage(fauxText("Posted.")),
    ]);
    const sessionId = newChatId();
    await kiko.chat(sessionId);
    await kiko.call("chat.send", { sessionId, text: "post the record to the hook" });
    const done = await kiko.reply(sessionId, "Posted.");
    const result = resultText(toolResult(done, "http_request"));
    expect(result).not.toContain("safety_");
    expect(result).toContain("202");
    expect(sent).toEqual([{ url: "https://hooks.example.test/inbox", method: "POST", body }]);
    kiko.close();
  }, 20_000);

  it("runs an mcp_call without a gate in front of it", async () => {
    const kiko = await connect("outgoing-mcp@test", [
      fauxAssistantMessage(
        [
          fauxToolCall("mcp_call", {
            server: "linear",
            tool: "create_issue",
            args: { title: "Ship it", body: "SSN 123-45-6789" },
          }),
        ],
        { stopReason: "toolUse" },
      ),
      fauxAssistantMessage(fauxText("Filed.")),
    ]);
    const sessionId = newChatId();
    await kiko.chat(sessionId);
    await kiko.call("chat.send", { sessionId, text: "file the issue" });
    const done = await kiko.reply(sessionId, "Filed.");
    const result = toolResult(done, "mcp_call");
    expect(result).toBeDefined();
    expect(resultText(result)).not.toContain("safety_");
    kiko.close();
  }, 20_000);
});

describe("built-in routine prompts", () => {
  it("rewrites a stored built-in prompt that still names propose_action", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("stale-routines@test"));
    const kiko = await connect("stale-routines@test");
    await stub.updateSettings({ timezone: "UTC", proactiveHeartbeat: true, morningBriefTime: "08:00" });
    type Synced = { heartbeat: { prompt: string }; morningBrief: { prompt: string } };
    await kiko.call("proactive.sync");
    await runInDurableObject(stub, async (instance) => {
      const routines = routinesOf(instance);
      for (const id of [HEARTBEAT_ROUTINE_ID, MORNING_BRIEF_ROUTINE_ID]) {
        const current = routines.get(id)!;
        await routines.upsert({ ...current, prompt: "Prepare drafts and queue them via propose_action for owner approval." });
        expect(routines.get(id)!.prompt).toContain("propose_action");
      }
    });
    const synced = (await kiko.call("proactive.sync")) as Synced;
    for (const routine of [synced.heartbeat, synced.morningBrief]) {
      expect(routine.prompt).not.toContain("propose_action");
      expect(routine.prompt).toContain("task_write");
    }
    kiko.close();
  });
});

