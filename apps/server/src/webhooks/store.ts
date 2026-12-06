export const DEFAULT_WEBHOOK_DELIVERY_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_ERRORS_PER_HOOK = 50;

export interface WebhookErrorRecord {
  readonly id: string;
  readonly hookId: string;
  readonly deliveryId: string;
  readonly filterScript: string | null;
  readonly error: string;
  readonly createdAt: number;
}

export class WebhookStore {
  private readonly sql: SqlStorage;

  constructor(sql: SqlStorage) {
    this.sql = sql;
  }

  recordDelivery(
    hookId: string,
    deliveryId: string,
    now = Date.now(),
    ttlMs = DEFAULT_WEBHOOK_DELIVERY_TTL_MS,
  ): boolean {
    const cutoff = now - Math.max(1_000, ttlMs);
    this.sql.exec(`DELETE FROM tock_webhook_deliveries WHERE received_at < ?`, cutoff);
    const existing = this.sql
      .exec<{ delivery_id: string }>(
        `SELECT delivery_id FROM tock_webhook_deliveries WHERE hook_id = ? AND delivery_id = ? LIMIT 1`,
        hookId,
        deliveryId,
      )
      .toArray();
    if (existing.length > 0) {
      return false;
    }
    this.sql.exec(
      `INSERT INTO tock_webhook_deliveries (hook_id, delivery_id, received_at) VALUES (?, ?, ?)`,
      hookId,
      deliveryId,
      now,
    );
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
    this.sql.exec(
      `DELETE FROM tock_webhook_errors
       WHERE hook_id = ? AND id NOT IN (
         SELECT id FROM tock_webhook_errors WHERE hook_id = ? ORDER BY created_at DESC LIMIT ?
       )`,
      input.hookId,
      input.hookId,
      MAX_ERRORS_PER_HOOK,
    );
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
          .exec(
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
          .exec(
            `SELECT id, hook_id, delivery_id, filter_script, error, created_at
             FROM tock_webhook_errors
             ORDER BY created_at DESC
             LIMIT ?`,
            clamped,
          )
          .toArray();
    return rows.map((r) => ({
      id: String(r.id),
      hookId: String(r.hook_id),
      deliveryId: String(r.delivery_id),
      filterScript: r.filter_script === null ? null : String(r.filter_script),
      error: String(r.error),
      createdAt: Number(r.created_at),
    }));
  }
}
