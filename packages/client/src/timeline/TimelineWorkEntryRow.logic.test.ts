import { describe, expect, it } from "vitest";

import type { WorkLogEntry } from "./session-logic";
import {
  buildToolCallExpandedBody,
  sliceThoughtPreviewSource,
  THOUGHT_PREVIEW_MAX_LENGTH,
  THOUGHT_PREVIEW_SOURCE_MAX_LENGTH,
  thoughtPreviewMarkdown,
  toolGroupSummaryIconName,
  workEntryRawCommand,
  workToneIcon,
} from "./TimelineWorkEntryRow.logic";

function entry(overrides: Partial<WorkLogEntry> = {}): WorkLogEntry {
  return { id: "entry-1", createdAt: "2026-12-01T00:00:00.000Z", label: "Ran a tool", tone: "tool", ...overrides };
}

describe("toolGroupSummaryIconName", () => {
  it.each([
    ["read", "eye"],
    ["edit", "square-pen"],
    ["command", "terminal"],
    ["search", "globe"],
    ["code-search", "search"],
    ["watch-pr", "pull-request"],
    ["reasoning", "brain"],
    ["agent-tool", "bot"],
    ["mixed", "hammer"],
  ] as const)("shows a %s group with the %s icon", (kind, icon) => {
    expect(toolGroupSummaryIconName(kind)).toBe(icon);
  });
});

describe("workToneIcon", () => {
  it.each([
    ["error", "circle-alert", "text-foreground/92"],
    ["thinking", "brain", "text-icon-muted"],
    ["info", "check", "text-muted-foreground"],
    ["tool", "zap", "text-foreground/92"],
  ] as const)("gives a %s entry the %s icon", (tone, iconName, className) => {
    expect(workToneIcon(tone)).toEqual({ iconName, className });
  });
});

describe("workEntryRawCommand", () => {
  it("offers the raw command only when it differs from the shown command", () => {
    expect(workEntryRawCommand({ command: "git status", rawCommand: "bash -lc 'git status'" })).toBe(
      "bash -lc 'git status'",
    );
    expect(workEntryRawCommand({ command: "git status", rawCommand: " git status " })).toBeNull();
    expect(workEntryRawCommand({ rawCommand: "git status" })).toBeNull();
    expect(workEntryRawCommand({ command: "git status", rawCommand: "   " })).toBeNull();
  });
});

describe("buildToolCallExpandedBody", () => {
  it("lists the raw command, the detail and the changed files under the label", () => {
    const body = buildToolCallExpandedBody(
      entry({
        command: "apply patch",
        rawCommand: "apply_patch <<EOF",
        detail: "Updated two files",
        changedFiles: ["/repo/src/a.ts", "/repo/src/b.ts", "/repo/src/a.ts"],
      }),
      "/repo",
      "Edited files",
      null,
    );
    expect(body).toBe("apply_patch <<EOF\n\nUpdated two files\n\nrepo/src/a.ts\nrepo/src/b.ts");
  });

  it("shows nothing more when the entry only repeats its label", () => {
    expect(
      buildToolCallExpandedBody(entry({ command: "git status", detail: "git status" }), undefined, "git status", null),
    ).toBeNull();
    expect(buildToolCallExpandedBody(entry(), undefined, "Ran a tool", null)).toBeNull();
  });

  it("leaves out the viewed image path that the row already shows", () => {
    expect(
      buildToolCallExpandedBody(
        entry({ detail: "/repo/shot.png", changedFiles: ["/repo/shot.png", "/repo/notes.md"] }),
        "/repo",
        "Viewed image",
        "/repo/shot.png",
      ),
    ).toBe("repo/notes.md");
  });

  it("shows a dynamic tool's input as formatted JSON", () => {
    const body = buildToolCallExpandedBody(
      entry({ itemType: "dynamic_tool", toolData: { input: { query: "flaky test" } } }),
      undefined,
      "Searched",
      null,
    );
    expect(body).toContain('"query": "flaky test"');
  });
});

describe("thought previews", () => {
  it("keeps a short thought whole and cuts a long one at the source limit", () => {
    expect(sliceThoughtPreviewSource("Considering the options")).toBe("Considering the options");
    const long = "a".repeat(THOUGHT_PREVIEW_SOURCE_MAX_LENGTH + 10);
    expect(sliceThoughtPreviewSource(long)).toBe("a".repeat(THOUGHT_PREVIEW_SOURCE_MAX_LENGTH));
  });

  it("never cuts an emoji in half at the limit", () => {
    const text = `${"a".repeat(THOUGHT_PREVIEW_SOURCE_MAX_LENGTH - 1)}😀 tail`;
    expect(sliceThoughtPreviewSource(text)).toBe("a".repeat(THOUGHT_PREVIEW_SOURCE_MAX_LENGTH - 1));
  });

  it("previews a thought with its fallback text at the preview length, reusing the same extensions", () => {
    const extensions = thoughtPreviewMarkdown("Thinking about caching");
    expect(extensions).toEqual({
      preview: { fallback: "Thinking about caching", maxLength: THOUGHT_PREVIEW_MAX_LENGTH },
    });
    expect(thoughtPreviewMarkdown("Thinking about caching")).toBe(extensions);
  });
});
