import type { EntryRecord, SubagentRecord } from "@kiko/protocol"
import { kikoTimelineInput, type KikoTimelineInput, type KikoTimelineSource } from "@kiko/client/tock/turnItems"

export type ThreadTimelineSource = Omit<KikoTimelineSource, "now"> & { readonly now?: number }

const derived = new WeakMap<readonly EntryRecord[], { readonly source: ThreadTimelineSource; readonly input: KikoTimelineInput }>()

const sameSource = (a: ThreadTimelineSource, b: ThreadTimelineSource): boolean =>
  a.threadId === b.threadId &&
  a.live === b.live &&
  a.steps === b.steps &&
  a.placed === b.placed &&
  a.parting === b.parting &&
  a.subagentsByCallId === b.subagentsByCallId &&
  a.now === b.now

/** One thread's timeline input, derived once per thread state and shared by its readers: the transcript and the composer dock. */
export function threadTimelineInput(source: ThreadTimelineSource): KikoTimelineInput {
  const cached = derived.get(source.entries)
  if (cached && sameSource(cached.source, source)) return cached.input
  const input = kikoTimelineInput({ ...source, now: source.now ?? Date.now() })
  derived.set(source.entries, { source, input })
  return input
}

const byCallId = new WeakMap<readonly SubagentRecord[], ReadonlyMap<string, SubagentRecord>>()

export function subagentsByCallIdOf(subagents: readonly SubagentRecord[]): ReadonlyMap<string, SubagentRecord> | undefined {
  if (subagents.length === 0) return undefined
  let map = byCallId.get(subagents)
  if (!map) {
    const next = new Map<string, SubagentRecord>()
    for (const sub of subagents) if (sub.callId) next.set(sub.callId, sub)
    byCallId.set(subagents, (map = next))
  }
  return map
}
