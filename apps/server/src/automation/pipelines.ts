import { newPipelineId, newRunId } from "@kiko/protocol";
import * as Cron from "effect/Cron";
import * as Result from "effect/Result";
import { pruneByCutoff } from "../lib/sql.js";
import { nextCronOccurrence } from "./schedule.js";

const MAX_PIPELINE_STEPS = 10;
const MAX_PIPELINE_INPUT_CHARS = 20_000;
const MAX_INSTRUCTIONS_CHARS = 4_000;
const MAX_NAME_CHARS = 60;
const CRON_FIVE_FIELD_RE = /^\S+\s+\S+\s+\S+\s+\S+\s+\S+$/;

export type PipelineStep =
  | { readonly kind: "channel"; readonly channelId: string; readonly instructions: string }
  | { readonly kind: "approval"; readonly note: string };

export interface PipelineRecord {
  readonly id: string;
  readonly name: string;
  readonly steps: readonly PipelineStep[];
  readonly cron: string | null;
  readonly schedulerJobId: string | null;
  readonly enabled: boolean;
  readonly updatedAt: number;
}

export interface PipelineStepRun {
  readonly index: number;
  readonly kind: "channel" | "approval";
  readonly channelId?: string;
  /** Snapshot of the step definition at run creation (instructions/note). */
  readonly instructions?: string;
  readonly note?: string;
  readonly status: "pending" | "running" | "waiting_approval" | "done" | "failed" | "skipped";
  readonly output?: string;
  readonly error?: string;
  readonly startedAt?: number;
  readonly endedAt?: number;
}

export interface PipelineRunRecord {
  readonly id: string;
  readonly pipelineId: string;
  readonly status: "running" | "waiting_approval" | "done" | "failed" | "cancelled";
  readonly currentStep: number;
  readonly steps: readonly PipelineStepRun[];
  readonly inputText: string;
  readonly startedAt: number;
  readonly endedAt: number | null;
  readonly error: string | null;
}

export interface PipelineDraft {
  readonly id?: string;
  readonly name: string;
  readonly steps: readonly PipelineStep[];
  readonly cron?: string | null;
  readonly enabled?: boolean;
  readonly timezone?: string;
}

export interface PipelineSchedulerLike {
  set(when: string, callback: "runPipeline", payload: { pipelineId: string }): Promise<{ id: string }>;
  cancel(id: string): Promise<boolean>;
}

export function validatePipeline(
  draft: PipelineDraft,
  hasChannel: (channelId: string) => boolean,
): { name: string; steps: PipelineStep[]; cron: string | null; enabled: boolean } {
  const name = draft.name.trim().slice(0, MAX_NAME_CHARS);
  if (!name) throw new Error("pipeline_name_required");
  if (!Array.isArray(draft.steps) || draft.steps.length === 0) {
    throw new Error("pipeline_steps_required");
  }
  if (draft.steps.length > MAX_PIPELINE_STEPS) {
    throw new Error(`pipeline_max_steps_${MAX_PIPELINE_STEPS}`);
  }
  const steps: PipelineStep[] = draft.steps.map((step, i) => {
    if (step.kind === "approval") {
      if (i === 0) throw new Error("pipeline_first_step_must_be_channel");
      return { kind: "approval", note: String(step.note ?? "").trim().slice(0, 500) };
    }
    if (!step.channelId || !hasChannel(step.channelId)) {
      throw new Error(`pipeline_unknown_channel:${step.channelId ?? ""}`);
    }
    const instructions = String(step.instructions ?? "").trim().slice(0, MAX_INSTRUCTIONS_CHARS);
    if (!instructions) throw new Error(`pipeline_step_instructions_required:${i + 1}`);
    return { kind: "channel", channelId: step.channelId, instructions };
  });
  const cron = draft.cron?.trim() || null;
  if (cron && (!CRON_FIVE_FIELD_RE.test(cron) || Result.isFailure(Cron.parse(cron)))) {
    throw new Error(`pipeline_invalid_cron:${cron}`);
  }
  return { name, steps, cron, enabled: draft.enabled !== false };
}

export function pipelineStepPrompt(input: {
  pipeline: string;
  step: number;
  steps: number;
  instructions: string;
  from: string;
  input: string;
  next: string;
}): string {
  return [
    `[Pipeline "${input.pipeline}", step ${input.step + 1} of ${input.steps}]`,
    input.instructions,
    "",
    `## Input from ${input.from}`,
    input.input.trim().slice(0, MAX_PIPELINE_INPUT_CHARS) || "(nothing)",
    "",
    `Your final reply is passed on to ${input.next}. Return the complete result, not a brief meta-summary.`,
  ].join("\n");
}

export class PipelineStore {
  private readonly sql: SqlStorage;
  private readonly scheduler: PipelineSchedulerLike;
  private readonly timezoneProvider?: string | (() => string);
  private runInserts = 0;

  constructor(sql: SqlStorage, scheduler: PipelineSchedulerLike, timezone?: string | (() => string)) {
    this.sql = sql;
    this.scheduler = scheduler;
    this.timezoneProvider = timezone;
  }

  /** Owner timezone: explicit arg > draft > constructor provider > tock_settings > UTC. */
  private resolveTimezone(explicit?: string): string {
    if (explicit?.trim()) return explicit.trim();
    const provided = typeof this.timezoneProvider === "function" ? this.timezoneProvider() : this.timezoneProvider;
    if (provided?.trim()) return provided.trim();
    try {
      const row = this.sql.exec<{ timezone: string | null }>(`SELECT timezone FROM tock_settings WHERE id = 1`).toArray()[0];
      if (row?.timezone?.trim()) return row.timezone.trim();
    } catch {
      // settings table may not exist in isolated unit-test stores
    }
    return "UTC";
  }

  /** (Re)arms the next cron occurrence, evaluated in the owner timezone. */
  async rescheduleCron(pipelineId: string, timezone?: string): Promise<string | null> {
    const pipeline = this.get(pipelineId);
    if (!pipeline?.enabled || !pipeline.cron) return null;
    const when = nextCronOccurrence(pipeline.cron, this.resolveTimezone(timezone));
    const job = await this.scheduler.set(when.toISOString(), "runPipeline", { pipelineId });
    if (pipeline.schedulerJobId && pipeline.schedulerJobId !== job.id) {
      await this.scheduler.cancel(pipeline.schedulerJobId).catch(() => {});
    }
    this.sql.exec(`UPDATE tock_pipelines SET scheduler_job_id = ?, updated_at = ? WHERE id = ?`, job.id, Date.now(), pipelineId);
    return job.id;
  }

  list(): PipelineRecord[] {
    return this.sql
      .exec(`SELECT id, name, steps_json, cron, scheduler_job_id, enabled, updated_at FROM tock_pipelines ORDER BY name ASC`)
      .toArray()
      .map((r) => this.mapRow(r));
  }

  get(id: string): PipelineRecord | undefined {
    const row = this.sql
      .exec(`SELECT id, name, steps_json, cron, scheduler_job_id, enabled, updated_at FROM tock_pipelines WHERE id = ?`, id)
      .toArray()[0];
    return row ? this.mapRow(row) : undefined;
  }

  async upsert(
    draft: PipelineDraft,
    hasChannel: (channelId: string) => boolean,
    timezone?: string,
  ): Promise<PipelineRecord> {
    const validated = validatePipeline(draft, hasChannel);
    const id = draft.id || newPipelineId();
    const existing = this.get(id);
    let schedulerJobId: string | null = null;
    if (validated.enabled && validated.cron) {
      const when = nextCronOccurrence(validated.cron, this.resolveTimezone(timezone ?? draft.timezone));
      const job = await this.scheduler.set(when.toISOString(), "runPipeline", { pipelineId: id });
      schedulerJobId = job.id;
    }
    if (existing?.schedulerJobId && existing.schedulerJobId !== schedulerJobId) {
      await this.scheduler.cancel(existing.schedulerJobId).catch(() => {});
    }
    const now = Date.now();
    this.sql.exec(
      `INSERT INTO tock_pipelines (id, name, steps_json, cron, scheduler_job_id, enabled, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         steps_json = excluded.steps_json,
         cron = excluded.cron,
         scheduler_job_id = excluded.scheduler_job_id,
         enabled = excluded.enabled,
         updated_at = excluded.updated_at`,
      id,
      validated.name,
      JSON.stringify(validated.steps),
      validated.cron,
      schedulerJobId,
      validated.enabled ? 1 : 0,
      now,
    );
    return this.get(id)!;
  }

  async delete(id: string): Promise<boolean> {
    const existing = this.get(id);
    if (!existing) return false;
    if (existing.schedulerJobId) {
      await this.scheduler.cancel(existing.schedulerJobId).catch(() => {});
    }
    this.sql.exec(`DELETE FROM tock_pipelines WHERE id = ?`, id);
    this.sql.exec(`DELETE FROM tock_pipeline_runs WHERE pipeline_id = ?`, id);
    return true;
  }

  createRun(pipeline: PipelineRecord, inputText: string): PipelineRunRecord {
    const id = newRunId();
    const now = Date.now();
    const steps: PipelineStepRun[] = pipeline.steps.map((s, index) => ({
      index,
      kind: s.kind,
      ...(s.kind === "channel"
        ? { channelId: s.channelId, instructions: s.instructions }
        : { note: s.note }),
      status: "pending",
    }));
    const run: PipelineRunRecord = {
      id,
      pipelineId: pipeline.id,
      status: "running",
      currentStep: 0,
      steps,
      inputText: inputText.slice(0, MAX_PIPELINE_INPUT_CHARS),
      startedAt: now,
      endedAt: null,
      error: null,
    };
    this.saveRun(run);
    this.runInserts += 1;
    if (this.runInserts % 64 === 0) {
      pruneByCutoff(this.sql, {
        table: "tock_pipeline_runs",
        orderColumn: "started_at",
        keep: 30,
        where: "pipeline_id = ?",
        params: [pipeline.id],
      });
    }
    return run;
  }

  getRun(runId: string): PipelineRunRecord | undefined {
    const row = this.sql
      .exec(`SELECT * FROM tock_pipeline_runs WHERE id = ?`, runId)
      .toArray()[0];
    return row ? this.mapRun(row) : undefined;
  }

  listRuns(pipelineId?: string, limit = 20): PipelineRunRecord[] {
    const rows = pipelineId
      ? this.sql
          .exec(
            `SELECT * FROM tock_pipeline_runs WHERE pipeline_id = ? ORDER BY started_at DESC LIMIT ?`,
            pipelineId,
            limit,
          )
          .toArray()
      : this.sql
          .exec(`SELECT * FROM tock_pipeline_runs ORDER BY started_at DESC LIMIT ?`, limit)
          .toArray();
    return rows.map((r) => this.mapRun(r));
  }

  saveRun(run: PipelineRunRecord): void {
    this.sql.exec(
      `INSERT INTO tock_pipeline_runs (id, pipeline_id, status, current_step, steps_json, input_text, started_at, ended_at, error)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         status = excluded.status,
         current_step = excluded.current_step,
         steps_json = excluded.steps_json,
         ended_at = excluded.ended_at,
         error = excluded.error`,
      run.id,
      run.pipelineId,
      run.status,
      run.currentStep,
      JSON.stringify(run.steps),
      run.inputText,
      run.startedAt,
      run.endedAt,
      run.error,
    );
  }

  private mapRow(r: Record<string, SqlStorageValue>): PipelineRecord {
    return {
      id: String(r.id),
      name: String(r.name),
      steps: JSON.parse(String(r.steps_json || "[]")) as PipelineStep[],
      cron: r.cron ? String(r.cron) : null,
      schedulerJobId: r.scheduler_job_id ? String(r.scheduler_job_id) : null,
      enabled: Number(r.enabled) === 1,
      updatedAt: Number(r.updated_at),
    };
  }

  private mapRun(r: Record<string, SqlStorageValue>): PipelineRunRecord {
    const st = String(r.status);
    return {
      id: String(r.id),
      pipelineId: String(r.pipeline_id),
      status:
        st === "waiting_approval" || st === "done" || st === "failed" || st === "cancelled"
          ? st
          : "running",
      currentStep: Number(r.current_step ?? 0),
      steps: JSON.parse(String(r.steps_json || "[]")) as PipelineStepRun[],
      inputText: String(r.input_text ?? ""),
      startedAt: Number(r.started_at),
      endedAt: r.ended_at === null ? null : Number(r.ended_at),
      error: r.error === null ? null : String(r.error),
    };
  }
}
