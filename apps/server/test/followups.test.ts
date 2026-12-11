import { newChatId } from "@kiko/protocol";
import { describe, expect, it } from "vitest";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import { followupsOf } from "@kiko/protocol";
import { connect, toolResult } from "./support/rpc.js";

const suggestions = [
  { emoji: "🔀", label: "Open the PR", prompt: "Open a pull request for the fix." },
  { emoji: "🧪", label: "Run tests", prompt: "Run the suite twenty times." },
  { emoji: "📝", label: "Release notes", prompt: "Draft the release note." },
  { emoji: "🚫", label: "A fourth one", prompt: "Never shown." },
  { emoji: "", label: "", prompt: "no label" },
];

describe("suggest_followups", () => {
  it("keeps the turn's follow-ups in its transcript, so a fresh subscribe (a reload) reads them back", async () => {
    const kiko = await connect("followups@test", [
      fauxAssistantMessage([fauxToolCall("suggest_followups", { suggestions })], { stopReason: "toolUse" }),
      fauxAssistantMessage(fauxText("Fixed.")),
    ]);
    const sessionId = newChatId();
    await kiko.chat(sessionId);
    expect(await kiko.call("chat.send", { sessionId, text: "fix the login loop" })).toMatchObject({ accepted: true });
    await kiko.reply(sessionId, "Fixed.");

    // A fresh subscription (a reload) reads the turn back from the transcript, follow-up call included.
    const reload = await kiko.chat(sessionId);
    const snapshot = reload.last("snapshot")!;
    const list = snapshot.entries.flatMap((entry) => entry.model ?? []);
    const call = list
      .flatMap((message) => (message.role === "assistant" && Array.isArray(message.content) ? (message.content as Array<{ type: string; name?: string; arguments?: Record<string, unknown> }>) : []))
      .find((block) => block.type === "toolCall" && block.name === "suggest_followups");
    expect(call).toBeDefined();
    expect(followupsOf(call!.arguments!)).toEqual(suggestions.slice(0, 3));
    expect(JSON.stringify(toolResult(list, "suggest_followups")?.content)).toContain('\\"shown\\":3');
    expect(kiko.events.some((event) => event.event.includes("followup"))).toBe(false);
    kiko.close();
  }, 20_000);
});
