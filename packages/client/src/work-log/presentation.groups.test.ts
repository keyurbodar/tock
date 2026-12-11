import { describe, expect, it } from "vitest";
import {
  normalizeCompactToolLabel,
  summarizeToolGroup,
  toolGroupAction,
  toolGroupSummaryKind,
  type WorkLogPresentationEntry,
} from "./presentation";

let next = 0;
const entry = (fields: Partial<WorkLogPresentationEntry>): WorkLogPresentationEntry => ({
  id: `w${(next += 1)}`,
  createdAt: "2026-01-01T00:00:00.000Z",
  label: "Tool",
  tone: "tool",
  ...fields,
});
const command = () => entry({ itemType: "command_execution", label: "Ran command", command: "ls" });
const read = (path?: string) => entry({ requestKind: "file-read", label: "Read", ...(path ? { toolData: { path } } : {}) });
const edit = (...changedFiles: string[]) => entry({ itemType: "file_change", label: "Changed files", changedFiles });
const webSearch = (label = "Searched the web") => entry({ itemType: "web_search", label });
const fileSearch = () => entry({ itemType: "file_search", label: "Searched files" });
const tool = () => entry({ itemType: "dynamic_tool", label: "fetch", toolTitle: "fetch" });
const approval = () => entry({ itemType: "approval_request", tone: "info", label: "Allow fetch?" });
const thought = () => entry({ itemType: "reasoning", tone: "thinking", label: "Thinking" });

describe("normalizeCompactToolLabel", () => {
  it("drops a trailing completion word and outer space", () => {
    expect(normalizeCompactToolLabel("  Read file completed ")).toBe("Read file");
    expect(normalizeCompactToolLabel("Search Complete")).toBe("Search");
    expect(normalizeCompactToolLabel("Completed the search")).toBe("Completed the search");
  });
});

describe("toolGroupAction", () => {
  it("tells a local code search from a web search", () => {
    expect(toolGroupAction(fileSearch())).toBe("code-search");
    expect(toolGroupAction(webSearch("grep TODO completed"))).toBe("code-search");
    expect(toolGroupAction(webSearch("Searched the web for grepping tips"))).toBe("search");
  });
});

describe("summarizeToolGroup", () => {
  it("counts the distinct files read or changed, and each step without a file once", () => {
    expect(summarizeToolGroup([read("a.ts"), read("a.ts"), read("b.ts")]).summary).toBe("Read 2 files");
    expect(summarizeToolGroup([read("a.ts"), read()]).summary).toBe("Read 2 files");
    expect(summarizeToolGroup([edit("a.ts", "b.ts"), edit("b.ts")]).summary).toBe("Changed 2 files");
    expect(summarizeToolGroup([edit("a.ts"), edit()]).summary).toBe("Changed 2 files");
  });

  it("names the two most telling kinds of step, in order, and counts the rest", () => {
    expect(summarizeToolGroup([tool(), webSearch(), command()]).summary).toBe(
      "Searched the web 1 time, ran 1 command, and performed 1 other action",
    );
    expect(summarizeToolGroup([webSearch(), read("a.ts"), command()]).summary).toBe(
      "Searched the web 1 time, ran 1 command, and performed 1 other action",
    );
    expect(summarizeToolGroup([command(), command()]).summary).toBe("Ran 2 commands");
  });

  it("does not count an approval as a step of its own", () => {
    expect(summarizeToolGroup([approval(), command()]).summary).toBe("Ran 1 command");
    expect(summarizeToolGroup([approval()]).summary).toBe("Received 1 update");
  });
});

describe("toolGroupSummaryKind", () => {
  it("is the one action all steps share", () => {
    expect(toolGroupSummaryKind([command(), command()])).toBe("command");
    expect(toolGroupSummaryKind([fileSearch(), webSearch("grep x")])).toBe("code-search");
    expect(toolGroupSummaryKind([read("a.ts")])).toBe("read");
    expect(toolGroupSummaryKind([approval(), command()])).toBe("command");
  });

  it("is mixed for different actions and reasoning for thoughts only", () => {
    expect(toolGroupSummaryKind([command(), read("a.ts")])).toBe("mixed");
    expect(toolGroupSummaryKind([thought(), thought()])).toBe("reasoning");
    expect(toolGroupSummaryKind([thought(), command()])).toBe("command");
  });

  it("tells generic tool steps apart by what ran them", () => {
    expect(toolGroupSummaryKind([tool(), tool()])).toBe("dynamic-tool");
    expect(toolGroupSummaryKind([entry({ itemType: "subagent", label: "Agent" })])).toBe("agent-tool");
    expect(toolGroupSummaryKind([entry({ tone: "thinking", label: "Planning" })])).toBe("agent-tool");
    expect(toolGroupSummaryKind([entry({ label: "Did a thing" })])).toBe("tone-tool");
    expect(toolGroupSummaryKind([tool(), entry({ label: "Did a thing" })])).toBe("mixed");
  });
});
