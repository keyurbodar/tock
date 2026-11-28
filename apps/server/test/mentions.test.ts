import { describe, expect, it } from "vitest";
import { fileParts, formatMention, parseMentions, splitMentions } from "@tock/protocol";

describe("mentions on the wire", () => {
  it("parses every kind the composer sends and leaves look-alikes as text", () => {
    const text = 'ask @helper:toast to check @file:f1/memory.sql. against #channel:c-9, @file:"f2/March numbers.pdf" and /schedule now; and/or /usr/bin #file:nope @app:github)';
    expect(parseMentions(text).map((m) => [m.kind, m.value, text.slice(m.start, m.end)])).toEqual([
      ["helper", "toast", "@helper:toast"],
      ["file", "f1/memory.sql", "@file:f1/memory.sql"],
      ["channel", "c-9", "#channel:c-9"],
      ["file", "f2/March numbers.pdf", '@file:"f2/March numbers.pdf"'],
      ["skill", "schedule", "/schedule"],
      ["app", "github", "@app:github"],
    ]);
  });

  it("round-trips through formatMention, quoting what needs it", () => {
    for (const [kind, value] of [["file", 'id/a "b" c.pdf'], ["channel", "abc"], ["skill", "summarise"], ["date", "2026-12-04T09:00"]] as const) {
      const [found] = parseMentions(`see ${formatMention(kind, value)} now`);
      expect(found).toMatchObject({ kind, value });
    }
    expect(fileParts("f1/apps/server/memory.sql")).toEqual({ id: "f1", name: "apps/server/memory.sql" });
    expect(splitMentions("hi #channel:x.").map((part) => (typeof part === "string" ? part : part.kind))).toEqual(["hi ", "channel", "."]);
  });
});
