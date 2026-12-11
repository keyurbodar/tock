import { entryWindow, type EntryRecord, type EntryWindow, type ToolResultContent } from "@kiko/protocol";
import type { PiHarness } from "agents/harness/pi";
import { isThreadId, type Threads } from "../channels/Threads.js";
import type { DomainRuntime } from "../platform/DomainRuntime.js";
import { publicEntries } from "./stream-diff.js";

/** What reading a chat's transcript needs: the thread service, the domain runtime and the pi harness. */
interface TranscriptSource {
  readonly threads: Threads["Service"];
  readonly domain: DomainRuntime;
  readonly harness: PiHarness;
}

const transcript = async (source: TranscriptSource, asked: string): Promise<readonly EntryRecord[]> => {
  const threadId = isThreadId(asked) ? asked : (source.domain.runSync(source.threads.threadOfSession(asked)) ?? asked);
  const session = source.domain.runSync(source.threads.session(threadId));
  return session === undefined ? [] : publicEntries(await source.harness.session(session).messages());
};

/** `chat.history`: a bounded page of the entries before `before` (contract C4). */
export const historyPage = async (source: TranscriptSource, asked: string, before: string, limit: number | undefined): Promise<EntryWindow> =>
  entryWindow(await transcript(source, asked), { before, limit });

/** `chat.toolOutput`: the entry with every tool body a window left out, and its tool result content. */
export async function toolOutput(
  source: TranscriptSource,
  asked: string,
  entryId: string,
): Promise<{ readonly body: ToolResultContent; readonly entry: EntryRecord }> {
  const entry = (await transcript(source, asked)).find((candidate) => candidate.id === entryId);
  if (!entry) throw new Error("tool_output_not_found");
  const result = entry.model?.find((message) => message.role === "toolResult");
  return { body: result?.role === "toolResult" ? result.content : [], entry };
}
