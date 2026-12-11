import { newChatId } from "@kiko/protocol";
import { fauxAssistantMessage, fauxText } from "@earendil-works/pi-ai";
import { describe, expect, it } from "vitest";
import { connect, until } from "./support/rpc.js";

const consolidation = fauxAssistantMessage(
  JSON.stringify({
    coreContent: "Owner is planning a Lisbon offsite.",
    channelContent: "Offsite budget is 20k EUR.",
    addItems: [{ kind: "fact", topic: "projects", content: "Lisbon offsite in March", scope: "global" }],
  }),
);

describe("chat memory", () => {
  it("is consolidated from the chat once it reaches ten messages", async () => {
    const turns = ["one", "two", "three", "four", "five"];
    const kiko = await connect("memory-every-ten@test", [...turns.map((turn) => fauxAssistantMessage(fauxText(`reply ${turn}`))), consolidation]);
    const chat = newChatId();
    for (const turn of turns) {
      await kiko.call("chat.send", { sessionId: chat, text: `turn ${turn}` });
      await kiko.reply(chat, `reply ${turn}`);
    }
    const memory = await until(async () => {
      const read = (await kiko.call("memory.get", {})) as { core: { content: string } };
      return read.core.content.includes("Lisbon") ? read : undefined;
    }, "the consolidated memory");
    expect(memory.core.content).toBe("Owner is planning a Lisbon offsite.");
    kiko.close();
  }, 30_000);
});
