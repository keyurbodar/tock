import { isAutoReplyEmail } from "agents/email";
import { bytesToBase64 } from "../lib/crypto.js";
import { pruneByCutoff } from "../lib/sql.js";
import { decodeEntities } from "../lib/text.js";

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

function isAscii(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) > 0x7f) return false;
  }
  return true;
}

export interface RawMimeInput {
  from: string;
  to: string;
  subject: string;
  body: string;
  inReplyTo?: string | null;
  references?: string | null;
}

function validateMimeAddresses(input: RawMimeInput): { from: string; to: string; messageId: string; normalizedBody: string } {
  const from = sanitizeHeader(input.from);
  const to = sanitizeHeader(input.to);
  if (!EMAIL_RE.test(from)) throw new Error(`invalid_from_address:${from}`);
  if (!EMAIL_RE.test(to)) throw new Error(`invalid_to_address:${to}`);
  const domain = from.split("@")[1] ?? "tock.local";
  return {
    from,
    to,
    messageId: `<${crypto.randomUUID()}@${domain}>`,
    normalizedBody: input.body.replace(/\r?\n/g, "\r\n"),
  };
}

export function buildRawMime(input: RawMimeInput): { messageId: string; raw: string } {
  const { from, to, messageId, normalizedBody } = validateMimeAddresses(input);
  const cleanSubject = sanitizeHeader(input.subject);
  const encodedSubject = isAscii(cleanSubject)
    ? cleanSubject
    : `=?UTF-8?B?${bytesToBase64(cleanSubject)}?=`;
  const headers = [
    `Date: ${new Date().toUTCString()}`,
    `From: <${from}>`,
    `To: <${to}>`,
    `Message-ID: ${messageId}`,
    `Subject: ${encodedSubject}`,
    ...(input.inReplyTo ? [`In-Reply-To: ${sanitizeHeader(input.inReplyTo)}`] : []),
    ...(input.references ? [`References: ${sanitizeHeader(input.references)}`] : []),
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    `Content-Transfer-Encoding: ${isAscii(normalizedBody) ? "7bit" : "8bit"}`,
  ];
  return { messageId, raw: `${headers.join("\r\n")}\r\n\r\n${normalizedBody}` };
}

export async function buildRawMimeAsync(input: RawMimeInput): Promise<{ messageId: string; raw: string }> {
  const { from, to, messageId, normalizedBody } = validateMimeAddresses(input);
  const { createMimeMessage } = await import("mimetext/browser");
  const msg = createMimeMessage();
  msg.setSender(from);
  msg.setRecipient(to);
  msg.setSubject(sanitizeHeader(input.subject));
  msg.setHeader("Message-ID", messageId);
  if (input.inReplyTo) {
    msg.setHeader("In-Reply-To", sanitizeHeader(input.inReplyTo));
  }
  if (input.references) {
    msg.setHeader("References", sanitizeHeader(input.references));
  }
  msg.addMessage({
    contentType: "text/plain",
    encoding: isAscii(normalizedBody) ? "7bit" : "8bit",
    data: normalizedBody,
  });
  return { messageId, raw: msg.asRaw() };
}

export interface MimeAttachment {
  readonly filename: string;
  readonly mime: string;
  readonly bytes: Uint8Array;
}

export interface ParsedMimeEmail {
  readonly text: string;
  readonly html: string | null;
  readonly subject: string | null;
  readonly attachments: readonly MimeAttachment[];
  readonly isAutoReply: boolean;
}

export function stripHtmlToText(html: string): string {
  const withoutHidden = html
    .replace(/<(script|style|head)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6]|blockquote)\s*>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  return decodeEntities(withoutHidden)
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function toUint8Array(content: ArrayBuffer | Uint8Array | string): Uint8Array {
  if (content instanceof Uint8Array) return content;
  if (content instanceof ArrayBuffer) return new Uint8Array(content);
  return new TextEncoder().encode(content);
}

export async function parseMimeEmail(
  raw: string | ArrayBuffer | Uint8Array,
): Promise<ParsedMimeEmail> {
  const { default: PostalMime } = await import("postal-mime");
  const email = await PostalMime.parse(raw);
  const html = email.html?.trim() || null;
  const plain = email.text?.trim() || "";
  const text = plain || (html ? stripHtmlToText(html) : "");
  const attachments: MimeAttachment[] = email.attachments.map((att, idx) => ({
    filename: (att.filename || `attachment-${idx + 1}.bin`).replace(/[\r\n/\\]+/g, "_"),
    mime: att.mimeType || "application/octet-stream",
    bytes: toUint8Array(att.content),
  }));
  return {
    text,
    html,
    subject: email.subject ?? null,
    attachments,
    isAutoReply: isAutoReplyEmail(email.headers),
  };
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
      pruneByCutoff(this.sql, {
        table: "tock_email_threads",
        orderColumn: "received_at",
        keep: 200,
      });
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

  listRecent(sinceMs: number, limit = 15): EmailThreadRecord[] {
    const clamped = Math.max(1, Math.min(100, Math.floor(limit)));
    return this.sql
      .exec(
        `SELECT * FROM tock_email_threads WHERE received_at >= ? ORDER BY received_at DESC LIMIT ?`,
        sinceMs,
        clamped,
      )
      .toArray()
      .map((r) => this.mapRow(r));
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
