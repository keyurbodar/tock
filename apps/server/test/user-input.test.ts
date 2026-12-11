import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { describe, expect, it } from "vitest";
import { buildUserInput } from "../src/do/user-input.js";
import { Files } from "../src/files/Files.js";

// A 1×1 transparent PNG.
const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));

/** Files that know a few ids, and record which ones the input asked for. */
function files(stored: Record<string, { mime: string; bytes: Uint8Array }>) {
  const asked: string[] = [];
  const service = {
    get: (id: string) =>
      Effect.sync(() => {
        asked.push(id);
        const file = stored[id];
        return file ? { meta: { mime: file.mime }, bytes: file.bytes } : null;
      }),
  };
  return { asked, run: <A, E>(effect: Effect.Effect<A, E, Files>) => Effect.runPromiseExit(Effect.provideService(effect, Files, service as never)) };
}
const ok = <A, E>(exit: Exit.Exit<A, E>): A => {
  if (Exit.isFailure(exit)) throw new Error(`expected a success, got ${String(exit.cause)}`);
  return exit.value;
};

describe("a message as pi reads it", () => {
  it("is the text itself when it names no file", async () => {
    const held = files({});
    expect(ok(await held.run(buildUserInput("just words")))).toBe("just words");
    expect(held.asked).toEqual([]);
  });

  it("stays text when the files it names are missing or not images", async () => {
    const held = files({ doc1: { mime: "application/pdf", bytes: new Uint8Array([1, 2, 3]) } });
    const text = "see (kiko-file:doc1) and @file:\"gone1/x.png";
    expect(ok(await held.run(buildUserInput(text)))).toBe(text);
    expect(held.asked).toEqual(["doc1", "gone1"]);
  });

  it("attaches up to four distinct images it names, fitted, after the text", async () => {
    const held = files(Object.fromEntries(["a", "b", "c", "d", "e"].map((id) => [id, { mime: "image/png", bytes: PNG }])));
    const text = "(kiko-file:a) (tock-file:b) (kiko-file:a) @file:c/one.png @file:\"d/two.png (kiko-file:e)";
    const input = ok(await held.run(buildUserInput(text)));
    // File links are read before @file mentions, each id once, and only the first four.
    expect(held.asked).toEqual(["a", "b", "e", "c"]);
    expect(Array.isArray(input)).toBe(true);
    const parts = input as Array<{ type: string; text?: string; mimeType?: string; data?: string }>;
    expect(parts[0]).toEqual({ type: "text", text: expect.stringContaining(text) });
    expect(parts.slice(1).map((part) => part.type)).toEqual(["image", "image", "image", "image"]);
    expect(parts.slice(1).every((part) => typeof part.data === "string" && part.data.length > 0)).toBe(true);
  });
});
