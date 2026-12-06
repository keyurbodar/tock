export const DEFAULT_WEBHOOK_DELIVERY_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_ERRORS_PER_HOOK = 50;
const PRUNE_EVERY = 64;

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
  private deliveryWrites = 0;
  private errorWrites = 0;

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
      const cutoff = this.sql
        .exec<{ created_at: number }>(
          `SELECT created_at FROM tock_webhook_errors
           WHERE hook_id = ?
           ORDER BY created_at DESC
           LIMIT 1 OFFSET ?`,
          input.hookId,
          MAX_ERRORS_PER_HOOK - 1,
        )
        .toArray()[0]?.created_at;
      if (cutoff !== undefined) {
        this.sql.exec(
          `DELETE FROM tock_webhook_errors WHERE hook_id = ? AND created_at < ?`,
          input.hookId,
          cutoff,
        );
      }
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
