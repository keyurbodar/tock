import { fauxAssistantMessage, fauxText } from "@earendil-works/pi-ai";
import { newChatId } from "@kiko/protocol";
import { runInDurableObject } from "cloudflare:test";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "vitest";
import type { TockDO } from "../src/do/index.js";
import { Files } from "../src/files/Files.js";
import { connect, type Kiko, type Message } from "./support/rpc.js";

const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));

const store = (kiko: Kiko, files: ReadonlyArray<readonly [string, string, Uint8Array]>) =>
  runInDurableObject(kiko.stub, (instance: TockDO) =>
    instance.domain.runPromise(
      Effect.forEach(files, ([name, mime, bytes]) => Effect.map(Files.use((store) => store.put(name, mime, bytes)), (meta) => meta.id)),
    ),
  );

const sentContent = async (kiko: Kiko, text: string) => {
  const threadId = newChatId();
  await kiko.call("chat.send", { sessionId: threadId, text, operationId: `op-${threadId}` });
  await kiko.reply(threadId, "seen");
  const user = (await kiko.messages(threadId)).find((message: Message) => message.role === "user");
  return user?.content;
};

describe("a message pi reads", () => {
  it("is the owner's text alone when it names no image", async () => {
    const kiko = await connect("user-input-plain@test", [fauxAssistantMessage(fauxText("seen"))]);
    const [pdf] = await store(kiko, [["brief.pdf", "application/pdf", new Uint8Array([1, 2, 3])]]);
    const text = `see (kiko-file:${pdf}) and @file:"file-missing/x.png`;
    expect(await sentContent(kiko, text)).toEqual(text);
    kiko.close();
  });

  it("carries each distinct image it names after the text, at most four", async () => {
    const kiko = await connect("user-input-images@test", [fauxAssistantMessage(fauxText("seen")), fauxAssistantMessage(fauxText("seen"))]);
    const ids = await store(kiko, ["a", "b", "c", "d", "e"].map((name) => [`${name}.png`, "image/png", PNG] as const));
    const two = await sentContent(kiko, `compare (kiko-file:${ids[0]}) with (tock-file:${ids[1]}) and again (kiko-file:${ids[0]})`);
    expect(two).toEqual([
      { type: "text", text: expect.stringContaining("compare") },
      { type: "image", mimeType: "image/png", data: expect.any(String) },
      { type: "image", mimeType: "image/png", data: expect.any(String) },
    ]);
    const five = ids.map((id, index) => (index % 2 === 0 ? `(kiko-file:${id})` : `@file:${id}/pic.png`)).join(" ");
    const capped = (await sentContent(kiko, five)) as Array<{ type: string }>;
    expect(capped.map((part) => part.type)).toEqual(["text", "image", "image", "image", "image"]);
    kiko.close();
  });
});
