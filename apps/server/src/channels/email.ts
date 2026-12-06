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
}

const MAX_MIME_DEPTH = 8;

function decodeBytes(bytes: Uint8Array, charset: string): string {
  const normalized = charset.trim().toLowerCase() || "utf-8";
  try {
    return new TextDecoder(normalized).decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

export function decodeBase64Bytes(input: string): Uint8Array {
  const cleaned = input.replace(/[^A-Za-z0-9+/=]/g, "");
  const padded = cleaned + "=".repeat((4 - (cleaned.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function decodeQuotedPrintableBytes(input: string): Uint8Array {
  const unfolded = input.replace(/=\r?\n/g, "");
  const bytes: number[] = [];
  for (let i = 0; i < unfolded.length; i++) {
    const ch = unfolded[i]!;
    if (ch === "=" && i + 2 < unfolded.length) {
      const hex = unfolded.slice(i + 1, i + 3);
      if (/^[0-9A-Fa-f]{2}$/.test(hex)) {
        bytes.push(parseInt(hex, 16));
        i += 2;
        continue;
      }
    }
    bytes.push(unfolded.charCodeAt(i) & 0xff);
  }
  return new Uint8Array(bytes);
}

function decodeRfc2047(value: string): string {
  return value.replace(
    /=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g,
    (_match, charset: string, encoding: string, encoded: string) => {
      try {
        if (encoding.toUpperCase() === "B") {
          return decodeBytes(decodeBase64Bytes(encoded), charset);
        }
        return decodeBytes(decodeQuotedPrintableBytes(encoded.replace(/_/g, " ")), charset);
      } catch {
        return encoded;
      }
    },
  );
}

export function stripHtmlToText(html: string): string {
  const withoutHidden = html
    .replace(/<(script|style|head)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6]|blockquote)\s*>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  const decoded = withoutHidden
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, h: string) => String.fromCodePoint(parseInt(h, 16)));
  return decoded
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function splitHeaderAndBody(raw: string): { headers: Map<string, string>; body: string } | null {
  const match = /\r?\n\r?\n/.exec(raw);
  if (!match) return null;
  const headerBlock = raw.slice(0, match.index);
  const lines = headerBlock.split(/\r?\n/);
  const unfolded: string[] = [];
  for (const line of lines) {
    if (/^[ \t]+/.test(line)) {
      if (unfolded.length === 0) return null;
      unfolded[unfolded.length - 1] = `${unfolded[unfolded.length - 1]!} ${line.trim()}`;
    } else if (/^[A-Za-z0-9-]+:\s*/.test(line)) {
      unfolded.push(line);
    } else {
      return null;
    }
  }
  if (unfolded.length === 0) return null;
  const headers = new Map<string, string>();
  for (const line of unfolded) {
    const colon = line.indexOf(":");
    const key = line.slice(0, colon).trim().toLowerCase();
    const val = line.slice(colon + 1).trim();
    if (!headers.has(key)) headers.set(key, val);
  }
  return { headers, body: raw.slice(match.index + match[0].length) };
}

function parseHeaderParams(headerValue: string): { value: string; params: Map<string, string> } {
  const parts = headerValue.split(";");
  const value = (parts[0] ?? "").trim().toLowerCase();
  const params = new Map<string, string>();
  for (const rawPart of parts.slice(1)) {
    const eq = rawPart.indexOf("=");
    if (eq < 0) continue;
    const key = rawPart.slice(0, eq).trim().toLowerCase();
    let val = rawPart.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (key.endsWith("*")) {
      const baseKey = key.slice(0, -1);
      const starMatch = /^[^']*'[^']*'(.*)$/.exec(val);
      if (starMatch) {
        try {
          params.set(baseKey, decodeURIComponent(starMatch[1]!));
        } catch {
          params.set(baseKey, starMatch[1]!);
        }
        continue;
      }
    }
    params.set(key, decodeRfc2047(val));
  }
  return { value, params };
}

function decodePartBody(body: string, encoding: string): Uint8Array {
  const enc = encoding.trim().toLowerCase();
  if (enc === "base64") return decodeBase64Bytes(body);
  if (enc === "quoted-printable") return decodeQuotedPrintableBytes(body);
  return new TextEncoder().encode(body);
}

function splitMultipart(body: string, boundary: string): string[] {
  const escaped = boundary.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const delimiter = new RegExp(`(?:^|\\r?\\n)--${escaped}(--)?(?:[ \\t]*\\r?\\n|$)`, "g");
  const parts: string[] = [];
  let lastEnd: number | null = null;
  for (const match of body.matchAll(delimiter)) {
    const start = match.index;
    const isClosing = Boolean(match[1]);
    if (lastEnd !== null) {
      parts.push(body.slice(lastEnd, start));
    }
    if (isClosing) break;
    lastEnd = start + match[0].length;
  }
  return parts;
}

export function parseMimeEmail(raw: string): ParsedMimeEmail {
  const plainParts: string[] = [];
  const htmlParts: string[] = [];
  const attachments: MimeAttachment[] = [];
  let rootSubject: string | null = null;

  const walk = (chunk: string, depth: number, isRoot: boolean): void => {
    if (depth > MAX_MIME_DEPTH) return;
    const split = splitHeaderAndBody(chunk);
    if (!split) {
      if (isRoot) plainParts.push(chunk.trim());
      return;
    }
    const { headers, body } = split;
    if (isRoot && headers.has("subject")) {
      rootSubject = decodeRfc2047(headers.get("subject")!);
    }

    const ct = parseHeaderParams(headers.get("content-type") ?? "text/plain; charset=utf-8");
    const cd = parseHeaderParams(headers.get("content-disposition") ?? "");
    const cte = headers.get("content-transfer-encoding") ?? "7bit";
    const mime = ct.value || "text/plain";
    const charset = ct.params.get("charset") ?? "utf-8";

    if (mime.startsWith("multipart/")) {
      const boundary = ct.params.get("boundary");
      if (!boundary) return;
      for (const sub of splitMultipart(body, boundary)) {
        walk(sub, depth + 1, false);
      }
      return;
    }

    const filename = cd.params.get("filename") ?? ct.params.get("name") ?? null;
    const isAttachment =
      cd.value === "attachment" ||
      (filename !== null && !mime.startsWith("text/")) ||
      (!mime.startsWith("text/") && mime !== "message/rfc822");

    const bytes = decodePartBody(body, cte);

    if (isAttachment) {
      const safeName = (filename || `attachment-${attachments.length + 1}.bin`).replace(/[\r\n/\\]+/g, "_");
      attachments.push({ filename: safeName, mime, bytes });
      return;
    }

    const decodedText = decodeBytes(bytes, charset).trim();
    if (!decodedText) return;
    if (mime === "text/plain") {
      plainParts.push(decodedText);
    } else if (mime === "text/html") {
      htmlParts.push(decodedText);
    } else {
      plainParts.push(decodedText);
    }
  };

  walk(raw, 0, true);

  const html = htmlParts.length > 0 ? htmlParts.join("\n\n") : null;
  const text =
    plainParts.length > 0
      ? plainParts.join("\n\n")
      : html
        ? stripHtmlToText(html)
        : "";

  return {
    text,
    html,
    subject: rootSubject,
    attachments,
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
