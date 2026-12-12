import { entryWindow } from "@kiko/protocol";
import { expect, it } from "vitest";
import { publicEntries, publicEntryById, publicWindow } from "../src/do/stream-diff.js";

it("returns the same public pages and records without copying the full transcript", () => {
  const raw = Array.from({ length: 250 }, (_, id) => ({
    id,
    kind: id % 3 === 0 ? "pi.system" : "pi.user",
    data: id === 101 ? "x".repeat(270_000) : String(id),
  }));
  const entries = publicEntries(raw);
  for (const before of [undefined, "missing", "0", "1", "3", "100", "103", "220"]) {
    for (const limit of [1, 15, 60, 100]) {
      expect(publicWindow(raw, before, limit)).toEqual(entryWindow(entries, { before, limit }));
    }
    if (before) expect(publicEntryById(raw, before)).toEqual(entries.find((e) => e.id === before));
  }
  expect(publicEntryById(raw, "3")).toBeUndefined();
  expect(publicWindow([])).toEqual(entryWindow([]));
});
