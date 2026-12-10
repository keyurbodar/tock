import { newHookId } from "@kiko/protocol";
import { deleteReturningChanged, PRUNE_EVERY, pruneByCutoff } from "../lib/sql.js";

const DEFAULT_WEBHOOK_DELIVERY_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_ERRORS_PER_HOOK = 50;

export function defaultWebhookSecretName(hookId: string): string {
  return `webhook_${hookId}`;
}

export interface WebhookRecord {
  readonly id: string;
  readonly name: string;
  readonly secretName: string;
  readonly filterScript: string | null;
  readonly channelId: string | null;
  readonly enabled: boolean;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface WebhookUpsertInput {
  /** Pass blank to mint a new canonical `hook_...` ULID; supplied ids, including legacy ones, are preserved. */
  readonly id: string;
  readonly name?: string;
  readonly secretName?: string;
  readonly filterScript?: string | null;
  readonly channelId?: string | null;
  readonly enabled?: boolean;
}

export interface WebhookErrorRecord {
  readonly id: string;
  readonly hookId: string;
  readonly deliveryId: string;
  readonly filterScript: string | null;
  readonly error: string;
  readonly createdAt: number;
}

interface WebhookRow {
  [key: string]: SqlStorageValue;
  id: string;
  name: string;
  secret_name: string;
  filter_script: string | null;
  channel_id: string | null;
  enabled: number;
  created_at: number;
  updated_at: number;
}

interface WebhookErrorRow {
  [key: string]: SqlStorageValue;
  id: string;
  hook_id: string;
  delivery_id: string;
  filter_script: string | null;
  error: string;
  created_at: number;
}

function mapHookRow(row: WebhookRow): WebhookRecord {
  return {
    id: row.id,
    name: row.name,
    secretName: row.secret_name,
    filterScript: row.filter_script,
    channelId: row.channel_id,
    enabled: row.enabled === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class WebhookStore {
  private readonly sql: SqlStorage;
  private deliveryWrites = 0;
  private errorWrites = 0;

  constructor(sql: SqlStorage) {
    this.sql = sql;
  }

  upsertHook(input: WebhookUpsertInput, now = Date.now()): WebhookRecord {
    // Caller-supplied ids (including legacy ids like "stripe-billing") are preserved; only mint when blank/omitted at runtime.
    const id = input.id?.trim() || newHookId();
    const existing = this.getHook(id);
    const name = input.name !== undefined ? input.name.trim() || id : (existing?.name ?? id);
    const secretName =
      input.secretName !== undefined
        ? input.secretName.trim() || defaultWebhookSecretName(id)
        : (existing?.secretName ?? defaultWebhookSecretName(id));
    const filterScript =
      input.filterScript !== undefined
        ? (input.filterScript?.trim() || null)
        : (existing?.filterScript ?? null);
    const channelId =
      input.channelId !== undefined
        ? (input.channelId?.trim() || null)
        : (existing?.channelId ?? null);
    const enabled = input.enabled !== undefined ? input.enabled : (existing?.enabled ?? true);
    const createdAt = existing?.createdAt ?? now;
    this.sql.exec(
      `INSERT INTO tock_webhooks (id, name, secret_name, filter_script, channel_id, enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         secret_name = excluded.secret_name,
         filter_script = excluded.filter_script,
         channel_id = excluded.channel_id,
         enabled = excluded.enabled,
         updated_at = excluded.updated_at`,
      id,
      name,
      secretName,
      filterScript,
      channelId,
      enabled ? 1 : 0,
      createdAt,
      now,
    );
    return {
      id,
      name,
      secretName,
      filterScript,
      channelId,
      enabled,
      createdAt,
      updatedAt: now,
    };
  }

  getHook(id: string): WebhookRecord | null {
    const row = this.sql
      .exec<WebhookRow>(
        `SELECT id, name, secret_name, filter_script, channel_id, enabled, created_at, updated_at
         FROM tock_webhooks
         WHERE id = ?
         LIMIT 1`,
        id,
      )
      .toArray()[0];
    return row ? mapHookRow(row) : null;
  }

  listHooks(): WebhookRecord[] {
    const rows = this.sql
      .exec<WebhookRow>(
        `SELECT id, name, secret_name, filter_script, channel_id, enabled, created_at, updated_at
         FROM tock_webhooks
         ORDER BY created_at DESC, id ASC`,
      )
      .toArray();
    return rows.map(mapHookRow);
  }

  deleteHook(id: string): boolean {
    this.sql.exec(`DELETE FROM tock_webhook_deliveries WHERE hook_id = ?`, id);
    this.sql.exec(`DELETE FROM tock_webhook_errors WHERE hook_id = ?`, id);
    return deleteReturningChanged(this.sql, `DELETE FROM tock_webhooks WHERE id = ?`, id);
  }

  hasDelivery(
    hookId: string,
    deliveryId: string,
    now = Date.now(),
    ttlMs = DEFAULT_WEBHOOK_DELIVERY_TTL_MS,
  ): boolean {
    const cutoff = now - Math.max(1_000, ttlMs);
    const existing = this.sql
      .exec<{ received_at: number }>(
        `SELECT received_at FROM tock_webhook_deliveries WHERE hook_id = ? AND delivery_id = ? LIMIT 1`,
        hookId,
        deliveryId,
      )
      .toArray();
    return existing.length > 0 && Number(existing[0]!.received_at) >= cutoff;
  }

  deleteDelivery(hookId: string, deliveryId: string): void {
    this.sql.exec(`DELETE FROM tock_webhook_deliveries WHERE hook_id = ? AND delivery_id = ?`, hookId, deliveryId);
  }

  recordDelivery(
    hookId: string,
    deliveryId: string,
    now = Date.now(),
    ttlMs = DEFAULT_WEBHOOK_DELIVERY_TTL_MS,
  ): boolean {
    const cutoff = now - Math.max(1_000, ttlMs);
    const existing = this.sql
      .exec<{ received_at: number }>(
        `SELECT received_at FROM tock_webhook_deliveries WHERE hook_id = ? AND delivery_id = ? LIMIT 1`,
        hookId,
        deliveryId,
      )
      .toArray();
    if (existing.length > 0 && Number(existing[0]!.received_at) >= cutoff) {
      return false;
    }
    this.sql.exec(
      `INSERT INTO tock_webhook_deliveries (hook_id, delivery_id, received_at) VALUES (?, ?, ?)
       ON CONFLICT(hook_id, delivery_id) DO UPDATE SET received_at = excluded.received_at`,
      hookId,
      deliveryId,
      now,
    );
    this.deliveryWrites++;
    if (this.deliveryWrites % PRUNE_EVERY === 0) {
      this.sql.exec(`DELETE FROM tock_webhook_deliveries WHERE received_at < ?`, cutoff);
    }
    return true;
  }

  pruneDeliveries(now = Date.now(), ttlMs = DEFAULT_WEBHOOK_DELIVERY_TTL_MS): void {
    const cutoff = now - Math.max(1_000, ttlMs);
    this.sql.exec(`DELETE FROM tock_webhook_deliveries WHERE received_at < ?`, cutoff);
  }

  recordError(input: {
    hookId: string;
    deliveryId: string;
    filterScript?: string | null;
    error: string;
    now?: number;
  }): WebhookErrorRecord {
    const id = crypto.randomUUID();
    const createdAt = input.now ?? Date.now();
    const errorText = input.error.slice(0, 1000);
    const filterScript = input.filterScript ?? null;
    this.sql.exec(
      `INSERT INTO tock_webhook_errors (id, hook_id, delivery_id, filter_script, error, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      id,
      input.hookId,
      input.deliveryId,
      filterScript,
      errorText,
      createdAt,
    );
    this.errorWrites++;
    if (this.errorWrites % PRUNE_EVERY === 0) {
      pruneByCutoff(this.sql, {
        table: "tock_webhook_errors",
        orderColumn: "created_at",
        keep: MAX_ERRORS_PER_HOOK,
        where: "hook_id = ?",
        params: [input.hookId],
      });
    }
    return {
      id,
      hookId: input.hookId,
      deliveryId: input.deliveryId,
      filterScript,
      error: errorText,
      createdAt,
    };
  }

  listErrors(hookId?: string, limit = 25): WebhookErrorRecord[] {
    const clamped = Math.max(1, Math.min(100, Math.floor(limit)));
    const rows = hookId
      ? this.sql
          .exec<WebhookErrorRow>(
            `SELECT id, hook_id, delivery_id, filter_script, error, created_at
             FROM tock_webhook_errors
             WHERE hook_id = ?
             ORDER BY created_at DESC
             LIMIT ?`,
            hookId,
            clamped,
          )
          .toArray()
      : this.sql
          .exec<WebhookErrorRow>(
            `SELECT id, hook_id, delivery_id, filter_script, error, created_at
             FROM tock_webhook_errors
             ORDER BY created_at DESC
             LIMIT ?`,
            clamped,
          )
          .toArray();
    return rows.map((r) => ({
      id: r.id,
      hookId: r.hook_id,
      deliveryId: r.delivery_id,
      filterScript: r.filter_script,
      error: r.error,
      createdAt: r.created_at,
    }));
  }
}
