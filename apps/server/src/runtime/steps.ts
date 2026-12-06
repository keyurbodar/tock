import type { StepRecord, StepsById } from "@tock/protocol"

type Block = { readonly type: string; readonly id?: string }
type Live =
  | {
      readonly run?: unknown
      readonly runFailure?: unknown
      readonly generation?: { readonly message?: { readonly timestamp?: number; readonly content?: readonly Block[] } }
      readonly tools?: readonly { readonly callId: string; readonly status: string }[]
    }
  | undefined

export class StepLog {
  private readonly open = new Map<
    string,
    Map<string, { readonly id: string; readonly kind: StepRecord["kind"]; readonly startedAt: number; slotted: boolean }>
  >()
  private readonly closed = new Map<string, Set<string>>()
  private readonly pendingTurn = new Map<string, StepRecord[]>()

  constructor(
    private readonly sql: SqlStorage,
    private readonly now: () => number = () => Date.now(),
  ) {
    sql.exec(
      `CREATE TABLE IF NOT EXISTS tock_turn_steps (
        session TEXT NOT NULL,
        turn_id TEXT NOT NULL,
        steps_json TEXT NOT NULL,
        PRIMARY KEY (session, turn_id)
      ) WITHOUT ROWID`,
    )
  }

  observe(session: string, live: Live): StepRecord[] {
    const at = this.now()
    const steps = this.open.get(session) ?? new Map()
    this.open.set(session, steps)
    const closed = this.closed.get(session) ?? new Set<string>()
    this.closed.set(session, closed)
    const pending = this.pendingTurn.get(session) ?? []
    this.pendingTurn.set(session, pending)

    const changed: StepRecord[] = []
    const message = live?.generation?.message
    const stamp = typeof message?.timestamp === "number" ? message.timestamp : undefined
    const blocks = stamp === undefined ? [] : (message?.content ?? [])
    const slots = new Map((live?.tools ?? []).map((slot) => [slot.callId, slot.status]))
    const streaming = new Set<string>()

    const start = (id: string, kind: StepRecord["kind"]) => {
      if (steps.has(id) || closed.has(id)) return
      steps.set(id, { id, kind, startedAt: at, slotted: false })
      changed.push({ id, kind, startedAt: at, status: "running" })
    }
    if (stamp !== undefined) {
      start(`${stamp}:message`, "message")
      streaming.add(`${stamp}:message`)
    }
    blocks.forEach((block, index) => {
      if (block.type === "thinking" && index === blocks.length - 1) {
        start(`${stamp}:${index}`, "thinking")
        streaming.add(`${stamp}:${index}`)
      }
      if (block.type === "toolCall" && block.id) start(block.id, "tool")
    })
    for (const id of slots.keys()) start(id, "tool")

    const over = live?.run === undefined && live?.generation === undefined
    for (const step of steps.values()) {
      let end = false
      if (step.kind === "thinking" || step.kind === "message") end = !streaming.has(step.id)
      else {
        const slot = slots.get(step.id)
        if (slot !== undefined) step.slotted = true
        end = slot === "done" || (step.slotted === true && slot === undefined) || over
      }
      if (!end) continue
      steps.delete(step.id)
      closed.add(step.id)
      const status =
        step.kind === "tool" && slots.get(step.id) !== "done" && over && live?.runFailure !== undefined
          ? "cancelled"
          : "done"
      const done: StepRecord = { id: step.id, kind: step.kind, startedAt: step.startedAt, endedAt: at, status }
      pending.push(done)
      changed.push(done)
    }

    if (over && steps.size === 0) {
      if (pending.length > 0) {
        const turnId = pending[0]!.id
        this.sql.exec(
          "INSERT OR REPLACE INTO tock_turn_steps (session, turn_id, steps_json) VALUES (?, ?, ?)",
          session,
          turnId,
          JSON.stringify(pending),
        )
      }
      closed.clear()
      this.pendingTurn.delete(session)
      this.open.delete(session)
      this.closed.delete(session)
    }
    return changed
  }

  list(session: string): StepsById {
    const out: Record<string, StepRecord> = {}
    for (const row of this.sql.exec<{ steps_json: string }>(
      "SELECT steps_json FROM tock_turn_steps WHERE session = ?",
      session,
    )) {
      const records = JSON.parse(String(row.steps_json)) as StepRecord[]
      for (const record of records) out[record.id] = record
    }
    for (const record of this.pendingTurn.get(session) ?? []) out[record.id] = record
    for (const step of this.open.get(session)?.values() ?? []) {
      out[step.id] = { id: step.id, kind: step.kind, startedAt: step.startedAt, status: "running" }
    }
    return out
  }
}
