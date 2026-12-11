import { newChatId } from "@kiko/protocol";
import { fauxAssistantMessage, fauxText, type FauxResponseStep } from "@earendil-works/pi-ai";
import { describe, expect, it } from "vitest";
import { scriptedAgent } from "./support/agent.js";
import { connect, until } from "./support/rpc.js";

describe("what a turn tells the model and the app", () => {
  it("describes the owner's mentions and visual edits to the model", async () => {
    const seen: string[] = [];
    const recorder: FauxResponseStep = (context) => {
      seen.push(JSON.stringify(context));
      return fauxAssistantMessage(fauxText("noted"));
    };
    const kiko = await connect("agent-mentions@test", Array.from({ length: 6 }, () => recorder));
    const trips = newChatId();
    await kiko.call("chat.send", { sessionId: trips, text: "trips channel" });
    await kiko.reply(trips, "noted");
    await kiko.call("thread.update", { threadId: trips, title: "Trips" });
    await kiko.call("skill.upsert", { name: "trip-planner", description: "Plans trips", bodyMd: "# Trip planner" });

    const main = newChatId();
    const text = `compare #channel:${trips} and #channel:chat_missing with /trip-planner, @app:github, @helper:toast, @file:file_1/notes.md and @date:2026-12-04T09:00`;
    await kiko.call("chat.send", { sessionId: main, text, visualContext: "<visual_state>budget=500</visual_state>" });
    await kiko.reply(main, "noted");
    const prompt = JSON.parse(seen.at(-1)!) as unknown;
    const flat = JSON.stringify(prompt);
    for (const line of [
      `- #channel:${trips}: the chat \\"Trips\\" (id ${trips})`,
      "- #channel:chat_missing: not found in Kiko",
      "- /trip-planner: the skill trip-planner: Plans trips (call skill_read to load it)",
      "- @app:github: the connected app github",
      "- @helper:toast: you, toast",
      `- @file:file_1/notes.md: the file \\"notes.md\\" (file id file_1; read it with your file tools)`,
      "- @date:2026-12-04T09:00: the time 2026-12-04T09:00",
      "budget=500",
    ]) {
      expect(flat).toContain(line);
    }
    kiko.close();
  }, 60_000);

  it("announces the tasks, cards and workspace files a turn changes", async () => {
    const kiko = await connect(
      "agent-announcements@test",
      scriptedAgent({
        "get organised": [
          () => ({ name: "task_write", args: { action: "propose", title: "Book flights" } }),
          () => ({ name: "show_surface", args: { title: "Budget", layout: [{ type: "Stats", items: [{ label: "Total", value: "$10" }] }], data: {} } }),
          () => ({ name: "file_write", args: { path: "/workspace/notes.md", content: "Lisbon in May" } }),
        ],
      }),
    );
    const main = newChatId();
    await kiko.call("chat.send", { sessionId: main, text: "get organised" });
    await kiko.reply(main, "done: get organised");
    const announced = (event: string, match: (payload: Record<string, unknown>) => boolean) =>
      until(() => kiko.events.find((candidate) => candidate.event === event && match(candidate.payload as Record<string, unknown>)), event);
    await announced("task.updated", (payload) => payload.title === "Book flights");
    await announced("surface.updated", (payload) => payload.title === "Budget");
    await announced("workspace.updated", (payload) => payload.path === "/workspace/notes.md");
    kiko.close();
  }, 60_000);
});
