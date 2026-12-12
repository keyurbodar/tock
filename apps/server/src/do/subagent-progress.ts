import type { ConversationView } from "@earendil-works/pi-durable";
import { fillSentence, TOOL_SENTENCES } from "@kiko/protocol";

/** What a running subagent is doing right now, read from its pi.live view: the active tool's sentence, "Thinking", or its first line of text. */
export function subagentProgress(
  view: ConversationView,
): { readonly text: string; readonly kind: "tool" | "thinking" | "text" } | null {
  const docs = view.docs as Record<string, unknown> | undefined;
  const live = docs?.["pi.live"] as
    | {
        generation?: {
          message?: {
            content?: ReadonlyArray<{
              type?: string;
              id?: string;
              name?: string;
              arguments?: Record<string, unknown>;
              thinking?: string;
              text?: string;
            }>;
          };
        };
        tools?: ReadonlyArray<{ callId?: string; name?: string; status?: string }>;
      }
    | undefined;
  if (!live) return null;

  const genBlocks = live.generation?.message?.content ?? [];
  const activeTool = live.tools?.findLast((t) => t.status === "running" || t.status === "pending");
  if (activeTool?.name) {
    let args: Record<string, unknown> = {};
    const genCall = genBlocks.find(
      (b) => b.type === "toolCall" && activeTool.callId && b.id === activeTool.callId,
    );
    if (genCall?.arguments && typeof genCall.arguments === "object") {
      args = genCall.arguments;
    } else {
      const rawEntries = (view as unknown as { entries?: ReadonlyArray<{ model?: ReadonlyArray<{ content?: unknown }> }> }).entries;
      const lastEntry = rawEntries?.at(-1);
      const entryBlocks = lastEntry?.model?.flatMap((m) => (Array.isArray(m.content) ? m.content : [])) ?? [];
      const entryCall = entryBlocks.find(
        (b): b is { type?: string; id?: string; arguments?: Record<string, unknown> } =>
          typeof b === "object" &&
          b !== null &&
          (b as { type?: unknown }).type === "toolCall" &&
          Boolean(activeTool.callId) &&
          (b as { id?: unknown }).id === activeTool.callId,
      );
      if (entryCall?.arguments && typeof entryCall.arguments === "object") {
        args = entryCall.arguments;
      }
    }
    const sentence = TOOL_SENTENCES[activeTool.name];
    const text = sentence
      ? fillSentence(sentence.status.inProgress, sentence.object?.(args))
      : activeTool.name;
    return { text, kind: "tool" };
  }

  const trailing = genBlocks.at(-1);
  if (trailing?.type === "thinking") {
    return { text: "Thinking", kind: "thinking" };
  }
  if (trailing?.type === "text" && typeof trailing.text === "string") {
    const line = trailing.text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean);
    if (line) {
      return { text: line.slice(0, 120), kind: "text" };
    }
  }
  return null;
}
