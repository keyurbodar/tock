import { fauxAssistantMessage, fauxText, fauxToolCall, type FauxResponseStep, type Message, type ToolCall as PiToolCall } from "@earendil-works/pi-ai";

export type ToolOutcome = { readonly name: string; readonly isError: boolean; readonly value: unknown };
export type ToolCall = { readonly name: string; readonly args: PiToolCall["arguments"] };
export type Step = (done: readonly ToolOutcome[]) => ToolCall;

const textOf = (content: unknown): string =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.map((block: { type?: string; text?: string }) => (block?.type === "text" ? (block.text ?? "") : "")).join("")
      : "";

const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

export const scriptedAgent = (turns: Readonly<Record<string, readonly Step[]>>, options: { readonly stallOn?: string; readonly steps?: number } = {}): FauxResponseStep[] => {
  const respond: FauxResponseStep = (context, streamOptions) => {
    const messages: readonly Message[] = context.messages;
    const lastUser = messages.findLastIndex((message) => message.role === "user");
    const userText = textOf(messages[lastUser]?.content);
    const done = messages
      .slice(lastUser + 1)
      .flatMap((message) => (message.role === "toolResult" ? [{ name: message.toolName, isError: message.isError, value: parsed(textOf(message.content)) }] : []));
    if (options.stallOn !== undefined && userText.includes(options.stallOn)) {
      return new Promise((_, reject) => streamOptions?.signal?.addEventListener("abort", () => reject(new Error("aborted"))));
    }
    const key = Object.keys(turns).find((candidate) => userText.includes(candidate));
    const step = key === undefined ? undefined : turns[key]![done.length];
    if (!step) return fauxAssistantMessage(fauxText(`done: ${userText}`));
    const call = step(done);
    return fauxAssistantMessage([fauxToolCall(call.name, call.args, { id: `call-${done.length}` })], { stopReason: "toolUse" });
  };
  return Array.from({ length: options.steps ?? 60 }, () => respond);
};

export const toolOutcomes = (messages: readonly { role: string; toolName?: string; content: unknown; isError?: boolean }[]): ToolOutcome[] =>
  messages.flatMap((message) =>
    message.role === "toolResult" ? [{ name: message.toolName ?? "", isError: message.isError === true, value: parsed(textOf(message.content)) }] : [],
  );
