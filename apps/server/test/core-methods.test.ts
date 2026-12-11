import { describe, expect, it } from "vitest";
import { runInDurableObject } from "cloudflare:test";
import { fauxAssistantMessage, fauxText } from "@earendil-works/pi-ai";
import { newChatId } from "@kiko/protocol";
import type { TockDO } from "../src/do/index.js";
import { Surfaces } from "../src/storage/Surfaces.js";
import { Visuals } from "../src/storage/Visuals.js";
import { connect, until, type Message } from "./support/rpc.js";

const unknownThread = { code: "request_failed", message: "unknown_thread" };
const userTexts = (list: readonly Message[]) => list.filter((message) => message.role === "user").map((message) => JSON.stringify(message.content));

describe("core socket methods", () => {
  it("answers a chat the client minted but never sent to as a draft", async () => {
    const kiko = await connect("core-draft@test");
    const draft = newChatId();
    expect(await kiko.call("session.messages", { sessionId: draft })).toEqual([]);
    expect(await kiko.call("chat.abort", { sessionId: draft })).toEqual({ aborted: false });
    expect(await kiko.fails("chat.history", { sessionId: draft, before: "end" })).toEqual(unknownThread);
    expect(await kiko.fails("chat.toolOutput", { sessionId: draft, entryId: "entry" })).toEqual(unknownThread);
    expect(await kiko.fails("chat.steer", { sessionId: draft, operationId: "op" })).toEqual(unknownThread);
    expect(await kiko.fails("ask.answer", { sessionId: draft, answer: "yes" })).toEqual(unknownThread);
    expect(await kiko.fails("session.configure", { sessionId: draft, thinkingLevel: "low" })).toEqual(unknownThread);
    expect(await kiko.fails("surface.action", { sessionId: draft, surfaceId: "s", version: 1, target: "t" })).toEqual(unknownThread);
    kiko.close();
  }, 30_000);

  it("reads the owner, lists and refreshes models, and refuses a model spec it cannot parse", async () => {
    const kiko = await connect("core-models@test", [fauxAssistantMessage(fauxText("hi"))]);
    const owner = await kiko.call("owner.get");
    const local = owner.email.split("@")[0] || owner.email;
    expect(owner.name).toBe(local.charAt(0).toUpperCase() + local.slice(1));

    const { model } = (await kiko.call("settings.get")) as { model: string };
    const provider = model.slice(0, model.indexOf("/"));
    const listed = (await kiko.call("models.list", { provider })) as { provider: string; id: string }[];
    expect(listed.map((entry) => `${entry.provider}/${entry.id}`)).toContain(model);

    expect(await kiko.call("models.refresh", { providers: [provider] })).toEqual({ refreshed: true, errorCount: 0 });
    await until(
      () => kiko.events.find((event) => event.event === "domain.changed" && (event.payload as { domain?: string; id?: string }).id === "refresh"),
      "the models refresh announcement",
    );

    expect(await kiko.fails("settings.update", { patch: { model: "no-provider" } })).toEqual({ code: "request_failed", message: "invalid_model_spec" });
    expect(await kiko.fails("session.configure", { model: "no-provider" })).toEqual({ code: "request_failed", message: "invalid_model_spec" });
    kiko.close();
  }, 30_000);

  it("configures a sent chat's pi session and steers nothing when no send is queued", async () => {
    const kiko = await connect("core-configure@test", [fauxAssistantMessage(fauxText("configured reply"))]);
    const threadId = newChatId();
    await kiko.call("chat.send", { sessionId: threadId, text: "hello" });
    await kiko.reply(threadId, "configured reply");
    const configured = (await kiko.call("session.configure", { sessionId: threadId, thinkingLevel: "low" })) as { sessionId: string; thinkingLevel: string };
    expect(configured.thinkingLevel).toBe("low");
    expect(configured.sessionId).not.toBe(threadId);
    expect(await kiko.call("chat.steer", { sessionId: threadId, operationId: "op-none" })).toEqual({ accepted: false, queued: [] });
    expect(await kiko.fails("chat.toolOutput", { sessionId: threadId, entryId: "missing" })).toEqual({ code: "request_failed", message: "tool_output_not_found" });
    kiko.close();
  }, 30_000);

  it("shares a visual by a signed link and refuses one that does not exist", async () => {
    const kiko = await connect("core-visual@test");
    const visualId = await runInDurableObject(kiko.stub, (instance: TockDO) => {
      const created = instance.domain.runSync(Visuals.use((visuals) => visuals.upsert({ title: "Chart", html: "<p>hi</p>" })));
      if (!created.ok) throw new Error(created.problems.join(", "));
      return created.visual.id;
    });
    const shared = (await kiko.call("visual.share", { visualId, ttlSeconds: 3600 })) as { token: string; urlPath: string; exp: number };
    expect(shared.urlPath).toBe(`/p/${shared.token}`);
    expect(shared.exp).toBeGreaterThan(Date.now());
    expect(await kiko.fails("visual.share", { visualId: "missing" })).toEqual({ code: "request_failed", message: "visual_not_found:missing" });
    kiko.close();
  }, 30_000);

  it("runs a surface action as the chat's next turn and refuses a target the surface does not have", async () => {
    const kiko = await connect("core-surface@test", [fauxAssistantMessage(fauxText("first reply")), fauxAssistantMessage(fauxText("action handled"))]);
    const threadId = newChatId();
    await kiko.call("chat.send", { sessionId: threadId, text: "show me a form" });
    await kiko.reply(threadId, "first reply");
    const surfaceId = await runInDurableObject(kiko.stub, async (instance: TockDO) => {
      const saved = await instance.domain.runPromise(
        Surfaces.use((surfaces) =>
          surfaces.upsert({
            channelId: threadId,
            title: "Deploy",
            layout: [
              {
                id: "cfg",
                type: "Form",
                title: "Deploy settings",
                children: [{ type: "TextField", label: "Branch", field: "/deploy/branch" }],
                submit: { label: "Deploy", action: { event: "deploy_now" } },
              },
            ],
            data: { deploy: { branch: "main" } },
          }),
        ),
      );
      if (!saved.ok) throw new Error(JSON.stringify(saved.problems));
      return saved.surface.id;
    });

    const refused = await kiko.call("surface.action", { sessionId: threadId, surfaceId, version: 1, target: "nowhere" });
    expect(refused.ok).toBe(false);
    const done = await kiko.call("surface.action", { sessionId: threadId, surfaceId, version: 1, target: "cfg#submit", values: { "/deploy/branch": "release" } });
    expect(done).toEqual({ ok: true, event: "deploy_now", surfaceId, version: 2 });
    const list = await kiko.reply(threadId, "action handled");
    expect(userTexts(list).some((text) => text.includes("[surface-action]") && text.includes("deploy_now"))).toBe(true);
    kiko.close();
  }, 30_000);
});
