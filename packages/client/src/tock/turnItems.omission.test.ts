import { entryWindow, type EntryRecord } from "@kiko/protocol";
import { describe, expect, it } from "vitest";
import { kikoTimelineInput, turnItemOmission } from "./turnItems";

const T0 = Date.UTC(2026, 11, 11, 9, 0, 0);
const at = (second: number) => T0 + second * 1000;
const big = "x".repeat(10_000);

const entries: EntryRecord[] = [
  { id: "e1", kind: "message", model: [{ role: "user", content: "Write and read the file", timestamp: at(0) }] },
  {
    id: "e2",
    kind: "message",
    model: [
      {
        role: "assistant",
        timestamp: at(1),
        stopReason: "toolUse",
        content: [
          { type: "toolCall", id: "call-write", name: "file_write", arguments: { path: "big.txt", content: big } },
          { type: "toolCall", id: "call-read", name: "file_read", arguments: { path: "big.txt" } },
          { type: "toolCall", id: "call-small", name: "http_request", arguments: { url: "https://example.com" } },
        ],
      },
    ],
  },
  { id: "e3", kind: "message", model: [{ role: "toolResult", toolCallId: "call-write", toolName: "file_write", content: [{ type: "text", text: "saved" }], isError: false, timestamp: at(2) }] },
  { id: "e4", kind: "message", model: [{ role: "toolResult", toolCallId: "call-read", toolName: "file_read", content: [{ type: "text", text: big }], isError: false, timestamp: at(3) }] },
  { id: "e5", kind: "message", model: [{ role: "toolResult", toolCallId: "call-small", toolName: "http_request", content: [{ type: "text", text: "200" }], isError: false, timestamp: at(4) }] },
];

const items = (list: readonly EntryRecord[]) =>
  kikoTimelineInput({ threadId: "thread-1", entries: list, live: null, steps: {}, now: at(10) }).visibleTurnItems;

describe("C4 omissions on turn items", () => {
  it("marks the tool items whose bodies a window left out, with the entry chat.toolOutput fetches", () => {
    const windowed = entryWindow(entries).entries;
    const byCall = new Map(items(windowed).map(({ item }) => [String(item.id), turnItemOmission(item)]));
    expect(byCall.get("call-read")).toEqual({ entryId: "e4", bytes: expect.any(Number) });
    expect(byCall.get("call-write")).toEqual({ entryId: "e2", bytes: expect.any(Number) });
    expect(byCall.get("call-small")).toBeUndefined();
  });

  it("carries no omission once the full entries are loaded", () => {
    for (const { item } of items(entries)) expect(turnItemOmission(item)).toBeUndefined();
  });
});
