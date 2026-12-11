import { newChatId } from "@kiko/protocol";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import { describe, expect, it } from "vitest";
import { connect, until, type Kiko, type Message } from "./support/rpc.js";

const notifyCalls = (...calls: { title: string; body: string; urgency: string }[]) => [
  fauxAssistantMessage(calls.map((args, index) => fauxToolCall("notify_owner", args, { id: `notify-${index}` })), { stopReason: "toolUse" }),
  fauxAssistantMessage(fauxText("Sent.")),
];

const results = (list: readonly Message[]) =>
  list
    .filter((message) => message.role === "toolResult" && message.toolName === "notify_owner")
    .map((message) => JSON.parse((message.content as { text: string }[])[0]!.text) as unknown);

const clock = (minutes: number) => `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

async function quietNow(kiko: Kiko) {
  const now = new Date();
  const minute = now.getUTCHours() * 60 + now.getUTCMinutes();
  await kiko.call("settings.update", { patch: { timezone: "UTC", quietHoursStart: clock((minute + 1430) % 1440), quietHoursEnd: clock((minute + 60) % 1440) } });
}

describe("notify_owner", () => {
  it("delivers an alert at once outside quiet hours and announces it to the owner's devices", async () => {
    const kiko = await connect("notify-awake@test", notifyCalls({ title: "Build green", body: "All checks passed", urgency: "low" }));
    const chat = newChatId();
    await kiko.call("chat.send", { sessionId: chat, text: "tell me when CI passes" });
    const list = await kiko.reply(chat, "Sent.");
    expect(results(list)).toEqual([{ delivered: true, queued: false, urgency: "low" }]);
    const pushed = await until(() => kiko.events.find((event) => event.event === "notification.push"), "the push announcement");
    expect(pushed.payload).toMatchObject({ title: "Build green", body: "All checks passed", urgency: "low" });
    kiko.close();
  }, 20_000);

  it("queues low and normal alerts during quiet hours for the digest, lets an urgent one through, and flushes the digest", async () => {
    const kiko = await connect(
      "notify-quiet@test",
      notifyCalls(
        { title: "FYI", body: "Newsletter drafted", urgency: "low" },
        { title: "Summary", body: "Weekly report ready", urgency: "normal" },
        { title: "Prod down", body: "API is 500ing", urgency: "urgent" },
      ),
    );
    await quietNow(kiko);
    const chat = newChatId();
    await kiko.call("chat.send", { sessionId: chat, text: "keep me posted" });
    const list = await kiko.reply(chat, "Sent.");
    expect(results(list)).toEqual([
      { delivered: false, queued: true, urgency: "low" },
      { delivered: false, queued: true, urgency: "normal" },
      { delivered: true, queued: false, urgency: "urgent" },
    ]);
    const queued = () => kiko.events.filter((event) => event.event === "notification.queued").map((event) => (event.payload as { title: string }).title);
    expect(await until(() => (queued().length >= 2 ? queued() : undefined), "the queued announcements")).toEqual(["FYI", "Summary"]);
    expect(((await kiko.call("notifications.list")) as { title: string }[]).map((note) => note.title)).toEqual(["FYI", "Summary"]);
    expect(await kiko.call("notifications.flush")).toMatchObject({ flushed: 2 });
    expect(await kiko.call("notifications.list")).toEqual([]);
    kiko.close();
  }, 20_000);
});
