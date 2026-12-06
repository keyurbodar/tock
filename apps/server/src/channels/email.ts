export interface SendEmailBinding {
  send(message: unknown): Promise<void>;
}

export interface EmailThreadRecord {
  readonly id: string;
  readonly channelId: string | null;
  readonly messageId: string | null;
  readonly fromAddr: string;
  readonly toAddr: string;
  readonly subject: string;
  readonly receivedAt: number;
}

const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

function sanitizeHeader(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

export function buildRawMime(input: {
  from: string;
  to: string;
  subject: string;
  body: string;
  inReplyTo?: string | null;
  references?: string | null;
}): { messageId: string; raw: string } {
  const from = sanitizeHeader(input.from);
  const to = sanitizeHeader(input.to);
  if (!EMAIL_RE.test(from)) throw new Error(`invalid_from_address:${from}`);
  if (!EMAIL_RE.test(to)) throw new Error(`invalid_to_address:${to}`);
  const domain = from.split("@")[1] ?? "tock.local";
  const messageId = `<${crypto.randomUUID()}@${domain}>`;
  const headers = [
    `From: ${from}`,
    `To: ${to}`,
    `Subject: ${sanitizeHeader(input.subject)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: ${messageId}`,
    `MIME-Version: 1.0`,
    `Content-Type: text/plain; charset=utf-8`,
  ];
  if (input.inReplyTo) {
    headers.push(`In-Reply-To: ${sanitizeHeader(input.inReplyTo)}`);
  }
  if (input.references) {
    headers.push(`References: ${sanitizeHeader(input.references)}`);
  }
  const normalizedBody = input.body.replace(/\r?\n/g, "\r\n");
  return { messageId, raw: `${headers.join("\r\n")}\r\n\r\n${normalizedBody}` };
}

export class EmailStore {
  private readonly sql: SqlStorage;
  private inserts = 0;

  constructor(sql: SqlStorage) {
    this.sql = sql;
  }

  recordInbound(input: {
    channelId: string | null;
    messageId: string | null;
    fromAddr: string;
    toAddr: string;
    subject: string;
  }): EmailThreadRecord {
    const id = crypto.randomUUID();
    const now = Date.now();
    this.sql.exec(
      `INSERT INTO tock_email_threads (id, channel_id, message_id, from_addr, to_addr, subject, received_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      id,
      input.channelId,
      input.messageId,
      input.fromAddr,
      input.toAddr,
      input.subject,
      now,
    );
    this.inserts += 1;
    if (this.inserts % 64 === 0) {
      const cutoff = this.sql
        .exec<{ received_at: number }>(
          `SELECT received_at FROM tock_email_threads ORDER BY received_at DESC LIMIT 1 OFFSET 200`,
        )
        .toArray()[0];
      if (cutoff !== undefined) {
        this.sql.exec(`DELETE FROM tock_email_threads WHERE received_at <= ?`, cutoff.received_at);
      }
    }
    return {
      id,
      channelId: input.channelId,
      messageId: input.messageId,
      fromAddr: input.fromAddr,
      toAddr: input.toAddr,
      subject: input.subject,
      receivedAt: now,
    };
  }

  get(id: string): EmailThreadRecord | undefined {
    const row = this.sql
      .exec(`SELECT * FROM tock_email_threads WHERE id = ?`, id)
      .toArray()[0];
    return row ? this.mapRow(row) : undefined;
  }

  latestForChannel(channelId?: string | null): EmailThreadRecord | undefined {
    const row = channelId
      ? this.sql
          .exec(`SELECT * FROM tock_email_threads WHERE channel_id = ? ORDER BY received_at DESC LIMIT 1`, channelId)
          .toArray()[0]
      : this.sql
          .exec(`SELECT * FROM tock_email_threads ORDER BY received_at DESC LIMIT 1`)
          .toArray()[0];
    return row ? this.mapRow(row) : undefined;
  }

  private mapRow(r: Record<string, SqlStorageValue>): EmailThreadRecord {
    return {
      id: String(r.id),
      channelId: r.channel_id ? String(r.channel_id) : null,
      messageId: r.message_id ? String(r.message_id) : null,
      fromAddr: String(r.from_addr),
      toAddr: String(r.to_addr),
      subject: String(r.subject),
      receivedAt: Number(r.received_at),
    };
  }
}
