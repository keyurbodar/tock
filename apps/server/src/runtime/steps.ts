import type { StepRecord, StepsById } from "@tock/protocol";

type Block = { readonly type: string; readonly id?: string };
type Live =
  | {
      readonly run?: unknown;
      readonly runFailure?: unknown;
      readonly generation?: { readonly message?: { readonly timestamp?: number; readonly content?: readonly Block[] } };
      readonly tools?: readonly { readonly callId: string; readonly status: string }[];
    }
  | undefined;

/**
 * The work log's step record, the way t3code keeps its activity log: every thinking block and tool call gets a stable
 * id, a start (when it first streams in) and an end (thinking: when a later block starts or the message stops; a tool
 * call: when its slot reports done, or when the run ends). Open steps live in memory and are sent to subscribers as
 * they change; a step is written once, when it ends, so a turn costs one row per step. History replays the rows, so a
 * reloaded chat shows the same times the live one did.
 */
export class StepLog {
  private readonly open = new Map<string, Map<string, { readonly id: string; readonly kind: StepRecord["kind"]; readonly startedAt: number; slotted: boolean }>>();
  private readonly closed = new Map<string, Set<string>>();

  constructor(
    private readonly sql: SqlStorage,
    private readonly now: () => number = () => Date.now(),
  ) {
    sql.exec(
      `CREATE TABLE IF NOT EXISTS tock_steps (
        session TEXT NOT NULL,
        id TEXT NOT NULL,
        kind TEXT NOT NULL,
        started INTEGER NOT NULL,
        ended INTEGER NOT NULL,
        status TEXT NOT NULL,
        PRIMARY KEY (session, id)
      )`,
    );
    const legacy = sql.exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'tock_thinking'").toArray().length;
    if (legacy) {
      sql.exec(
        "INSERT OR IGNORE INTO tock_steps (session, id, kind, started, ended, status) SELECT session, msg || ':' || block, 'thinking', started, ended, 'done' FROM tock_thinking WHERE ended IS NOT NULL",
      );
      sql.exec("DROP TABLE tock_thinking");
    }
  }

  /** Feed the session's pi.live doc after every change. Returns the steps that started or ended, for broadcast. */
  observe(session: string, live: Live): StepRecord[] {
    const at = this.now();
    const steps = this.open.get(session) ?? new Map();
    this.open.set(session, steps);
    const closed = this.closed.get(session) ?? new Set<string>();
    this.closed.set(session, closed);
    const changed: StepRecord[] = [];
    const message = live?.generation?.message;
    const stamp = typeof message?.timestamp === "number" ? message.timestamp : undefined;
    const blocks = stamp === undefined ? [] : (message?.content ?? []);
    const slots = new Map((live?.tools ?? []).map((slot) => [slot.callId, slot.status]));
    const streaming = new Set<string>();

    const start = (id: string, kind: StepRecord["kind"]) => {
      if (steps.has(id) || closed.has(id)) return;
      steps.set(id, { id, kind, startedAt: at, slotted: false });
      changed.push({ id, kind, startedAt: at, status: "running" });
    };
    // Each assistant message is a step too: pi stamps a message when it starts, so its end is only known here, and the
    // turn's "Worked for" needs it (a one-message reply would otherwise read as a few milliseconds).
    if (stamp !== undefined) {
      start(`${stamp}:message`, "message");
      streaming.add(`${stamp}:message`);
    }
    blocks.forEach((block, index) => {
      if (block.type === "thinking" && index === blocks.length - 1) {
        start(`${stamp}:${index}`, "thinking");
        streaming.add(`${stamp}:${index}`);
      }
      if (block.type === "toolCall" && block.id) start(block.id, "tool");
    });
    for (const id of slots.keys()) start(id, "tool");

    const over = live?.run === undefined && live?.generation === undefined;
    for (const step of steps.values()) {
      let end = false;
      if (step.kind === "thinking" || step.kind === "message") end = !streaming.has(step.id);
      else {
        const slot = slots.get(step.id);
        if (slot !== undefined) step.slotted = true;
        end = slot === "done" || (step.slotted === true && slot === undefined) || over;
      }
      if (!end) continue;
      steps.delete(step.id);
      closed.add(step.id);
      const status = step.kind === "tool" && slots.get(step.id) !== "done" && over && live?.runFailure !== undefined ? "cancelled" : "done";
      const done: StepRecord = { id: step.id, kind: step.kind, startedAt: step.startedAt, endedAt: at, status };
      const fresh = this.sql
        .exec("INSERT OR IGNORE INTO tock_steps (session, id, kind, started, ended, status) VALUES (?, ?, ?, ?, ?, ?) RETURNING id", session, done.id, done.kind, done.startedAt, at, status)
        .toArray().length;
      if (fresh) changed.push(done);
    }
    if (over && steps.size === 0) closed.clear();
    return changed;
  }

  /** Every step of a session, finished ones from storage and the ones still running from memory. */
  list(session: string): StepsById {
    const out: Record<string, StepRecord> = {};
    for (const row of this.sql.exec<{ id: string; kind: string; started: number; ended: number; status: string }>(
      "SELECT id, kind, started, ended, status FROM tock_steps WHERE session = ?",
      session,
    ))
      out[row.id] = { id: row.id, kind: row.kind as StepRecord["kind"], startedAt: row.started, endedAt: row.ended, status: row.status as StepRecord["status"] };
    for (const step of this.open.get(session)?.values() ?? []) out[step.id] = { id: step.id, kind: step.kind, startedAt: step.startedAt, status: "running" };
    return out;
  }
}
