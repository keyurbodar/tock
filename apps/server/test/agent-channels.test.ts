import { runInDurableObject } from "cloudflare:test";
import { newChatId } from "@kiko/protocol";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { describe, expect, it } from "vitest";
import { Threads } from "../src/channels/Threads.js";
import { kikoToolsDeps, type KikoContext } from "../src/do/context.js";
import { PiError } from "../src/do/DoInstance.js";
import type { TockDO } from "../src/do/index.js";
import { InvalidModelSpec } from "../src/do/SessionOps.js";
import { scriptedAgent, toolOutcomes } from "./support/agent.js";
import { connect } from "./support/rpc.js";

type Created = { readonly channelId: string; readonly title: string };
type History = { readonly messages: readonly { readonly role: string; readonly text: string; readonly channelId: string }[] };
type Search = { readonly hits: readonly { readonly channelId: string; readonly text: string }[] };

describe("the channel tools", () => {
  it("create a channel, hand it work, and read back what it said", async () => {
    let channelId = "";
    const kiko = await connect(
      "agent-channels@test",
      scriptedAgent({
        "open a trips channel": [
          () => ({ name: "channel", args: { action: "create", title: "Trips", folder: "Travel", brief: "Plan every trip", emailAlias: "Trips" } }),
          (done) => ({ name: "channel", args: { action: "post", channelId: (done[0]!.value as Created).channelId, text: "Book the Lisbon flights" } }),
          () => ({ name: "channel", args: { action: "post", channelId: "chat_missing", text: "anyone?" } }),
        ],
        "what did trips say": [
          () => ({ name: "read_history", args: { channelId } }),
          () => ({ name: "read_history", args: { channelId, limit: 1 } }),
          () => ({ name: "read_history", args: { channelId: "chat_missing" } }),
          () => ({ name: "read_history", args: {} }),
          () => ({ name: "read_history", args: { query: "Lisbon" } }),
          () => ({ name: "channel", args: { action: "list" } }),
        ],
      }),
    );
    const main = newChatId();
    await kiko.call("chat.send", { sessionId: main, text: "open a trips channel" });
    const [created, posted, refused] = toolOutcomes(await kiko.reply(main, "done: open a trips channel"));
    channelId = (created!.value as Created).channelId;
    expect(created!.value).toEqual({ channelId, title: "Trips" });
    expect(posted!.value).toEqual({ ok: true, channelId });
    expect(refused).toMatchObject({ isError: true, value: expect.stringContaining("unknown_channel:chat_missing") });

    const handedOff = await kiko.reply(channelId, "done: [channel-handoff] Book the Lisbon flights");
    expect(handedOff[0]).toMatchObject({ role: "user", content: "[channel-handoff] Book the Lisbon flights" });
    expect(await kiko.call("thread.configure", { threadId: channelId, patch: {} })).toMatchObject({ brief: "Plan every trip", emailAlias: "trips" });
    expect((await kiko.call("session.list")).threads.find((thread) => thread.id === channelId)?.meta).toMatchObject({ title: "Trips", folder: "Travel" });

    await kiko.call("chat.send", { sessionId: main, text: "what did trips say" });
    const outcomes = toolOutcomes(await kiko.reply(main, "done: what did trips say")).slice(3);
    const [history, latest, missing, own, search, list] = outcomes.map((outcome) => outcome.value);
    expect((history as History).messages.map(({ role, text }) => ({ role, text }))).toEqual([
      { role: "user", text: "[channel-handoff] Book the Lisbon flights" },
      { role: "assistant", text: "done: [channel-handoff] Book the Lisbon flights" },
    ]);
    expect((history as History).messages.every((message) => message.channelId === channelId)).toBe(true);
    expect((latest as History).messages.map((message) => message.text)).toEqual(["done: [channel-handoff] Book the Lisbon flights"]);
    expect((missing as History).messages).toEqual([]);
    expect((own as History).messages.map((message) => message.text)).toContain("open a trips channel");
    expect((search as Search).hits.some((hit) => hit.text.includes("Book the Lisbon flights"))).toBe(true);
    expect(list).toMatchObject({ channels: expect.arrayContaining([expect.objectContaining({ id: channelId, title: "Trips", folder: "Travel" })]) });
    kiko.close();
  }, 60_000);

  it("report a history the harness cannot read as an error instead of an empty channel", async () => {
    const orphan = newChatId();
    const kiko = await connect("agent-channels-orphan@test", scriptedAgent({ "read the orphan": [() => ({ name: "read_history", args: { channelId: orphan } })] }));
    await runInDurableObject(kiko.stub, (instance: TockDO) => instance.domain.runPromise(Threads.use((threads) => threads.bind(orphan, "session-that-does-not-exist"))));
    const main = newChatId();
    await kiko.call("chat.send", { sessionId: main, text: "read the orphan" });
    expect(toolOutcomes(await kiko.reply(main, "done: read the orphan"))[0]).toMatchObject({ isError: true, value: expect.stringContaining("session-that-does-not-exist") });
    kiko.close();
  }, 30_000);

  it("fail a channel create or handoff the harness refuses instead of reporting success", async () => {
    const kiko = await connect("agent-channels-faults@test");
    const failures = await runInDurableObject(kiko.stub, async (instance: TockDO) => {
      const ctx = (instance as unknown as { kikoCtx: KikoContext }).kikoCtx;
      const channel = newChatId();
      await instance.domain.runPromise(Threads.use((threads) => threads.bind(channel, "session-of-a-channel")));
      const sessionsDown = new Proxy(ctx.harness, {
        get: (target, key) =>
          key === "sessions" ? new Proxy(target.sessions, { get: (sessions, name) => (name === "create" ? () => Promise.reject(new Error("harness down")) : Reflect.get(sessions, name)) }) : Reflect.get(target, key),
      });
      const wakeFails = (error: PiError | InvalidModelSpec): KikoContext => ({ ...ctx, ops: { ...ctx.ops, wake: () => Effect.fail(error) } });
      const failureOf = async <A>(effect: Effect.Effect<A>) => {
        const exit = await instance.domain.runPromiseExit(effect);
        return Exit.isFailure(exit) ? String(exit.cause) : "succeeded";
      };
      return {
        create: await failureOf(kikoToolsDeps({ ...ctx, harness: sessionsDown }).createChannel({ title: "Trips" })),
        harness: await failureOf(kikoToolsDeps(wakeFails(new PiError({ message: "harness down" }))).postToChannel(channel, "hello")),
        model: await failureOf(kikoToolsDeps(wakeFails(new InvalidModelSpec({ message: "invalid_model_spec" }))).postToChannel(channel, "hello")),
      };
    });
    expect(failures.create).toContain("harness down");
    expect(failures.harness).toContain("harness down");
    expect(failures.model).toContain("invalid_model_spec");
    kiko.close();
  }, 30_000);
});
