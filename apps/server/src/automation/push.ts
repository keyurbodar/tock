import type { DomainRuntime } from "../platform/DomainRuntime.js";
import { CLOCK_TIME_RE } from "@kiko/protocol";
import * as Clock from "effect/Clock";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Signature from "effect/crypto/Signature";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Jwk from "effect/jose/Jwk";
import * as Jwt from "effect/jose/Jwt";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { base64UrlToBytes, bytesToBase64Url, concatBytes } from "../lib/crypto.js";
import { runSettledBounded } from "../lib/effect.js";
import { deleteReturningChanged } from "../lib/sql.js";
import type { Guards } from "../runtime/Guards.js";
import type {
  NotificationUrgency,
  PushDevice,
  PushSubscriptionRecord,
  QueuedNotificationRecord,
} from "../types.js";

const encoder = new TextEncoder();
const RECORD_SIZE = 4096;
const PAYLOAD_LIMIT = 3993;

/** The push message the service worker shows: title, body, and the path a tap opens. */
export function fitPushPayload(title: string, body: string, url = "/"): Uint8Array {
  const ts = Date.now();
  let t = Array.from(title).slice(0, 200);
  let b = Array.from(body).slice(0, 1500);
  let u = Array.from(url);
  for (;;) {
    const bytes = encoder.encode(JSON.stringify({ title: t.join(""), body: b.join(""), ts, url: u.join("") }));
    if (bytes.length <= PAYLOAD_LIMIT) return bytes;
    if (b.length > 0) b = b.slice(0, Math.floor(b.length * 0.8));
    else if (t.length > 0) t = t.slice(0, Math.floor(t.length * 0.8));
    else if (u.length > 0) u = u.slice(0, Math.floor(u.length * 0.8));
    else return bytes;
  }
}

const WEB_PUSH_INFO = encoder.encode("WebPush: info\0");
const CONTENT_ENCODING_INFO = encoder.encode("Content-Encoding: aes128gcm\0");
const NONCE_INFO = encoder.encode("Content-Encoding: nonce\0");

async function hkdf(
  secret: Uint8Array,
  salt: Uint8Array,
  info: Uint8Array,
  bits: number,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"]);
  const algorithm: SubtleCryptoDeriveKeyAlgorithm = { name: "HKDF", hash: "SHA-256", salt, info };
  return new Uint8Array(await crypto.subtle.deriveBits(algorithm, key, bits));
}

export async function encryptWebPushPayload(
  keys: { p256dh: string; auth: string },
  plaintext: Uint8Array,
): Promise<Uint8Array> {
  if (plaintext.length > PAYLOAD_LIMIT) {
    throw new RangeError("push payload exceeds single aes128gcm record limit");
  }
  const subscriberKey = base64UrlToBytes(keys.p256dh);
  const authSecret = base64UrlToBytes(keys.auth);

  const ephemeral = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ]);
  if (!("privateKey" in ephemeral)) throw new Error("expected ECDH key pair");
  const rawPub = await crypto.subtle.exportKey("raw", ephemeral.publicKey);
  if (!(rawPub instanceof ArrayBuffer)) throw new Error("expected raw P-256 public key");
  const ephemeralKey = new Uint8Array(rawPub);

  const subscriberPublic = await crypto.subtle.importKey(
    "raw",
    subscriberKey,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const ecdh: SubtleCryptoDeriveKeyAlgorithm & { public: CryptoKey } = {
    name: "ECDH",
    public: subscriberPublic,
  };
  const shared = new Uint8Array(await crypto.subtle.deriveBits(ecdh, ephemeral.privateKey, 256));
  const ikm = await hkdf(
    shared,
    authSecret,
    concatBytes(WEB_PUSH_INFO, subscriberKey, ephemeralKey),
    256,
  );

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(ikm, salt, CONTENT_ENCODING_INFO, 128);
  const nonce = await hkdf(ikm, salt, NONCE_INFO, 96);

  const record = new Uint8Array(plaintext.length + 1);
  record.set(plaintext);
  record[plaintext.length] = 2;

  const aes = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce, tagLength: 128 }, aes, record),
  );

  const header = new Uint8Array(16 + 4 + 1 + ephemeralKey.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE, false);
  header[20] = ephemeralKey.length;
  header.set(ephemeralKey, 21);
  return concatBytes(header, ciphertext);
}

function parseMinutes(hhmm: string): number | null {
  const m = CLOCK_TIME_RE.exec(hhmm.trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

const VapidClaims = Schema.Struct({
  aud: Schema.String,
  exp: Schema.Number,
  sub: Schema.String,
});

const vapidCryptoLayer = Signature.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto));

function getLocalMinutes(now: Date, timezone: string): number {
  const zoned = DateTime.makeZoned(now, { timeZone: timezone });
  if (Option.isSome(zoned)) {
    const parts = DateTime.toParts(zoned.value);
    return parts.hour * 60 + parts.minute;
  }
  return now.getUTCHours() * 60 + now.getUTCMinutes();
}

export function isWithinQuietHours(
  now: Date,
  timezone: string,
  startHHMM: string | null,
  endHHMM: string | null,
): boolean {
  if (!startHHMM || !endHHMM) return false;
  if (Option.isNone(DateTime.zoneFromString(timezone))) {
    throw new RangeError(`invalid_timezone:${timezone}`);
  }
  const start = parseMinutes(startHHMM);
  const end = parseMinutes(endHHMM);
  if (start === null || end === null || start === end) return false;
  const cur = getLocalMinutes(now, timezone);
  if (start < end) {
    return cur >= start && cur < end;
  }
  return cur >= start || cur < end;
}

export interface VapidConfig {
  publicKey?: string;
  privateKey?: string;
  subject?: string;
}

export class PushNotifier {
  private readonly sql: SqlStorage;
  private readonly guards: Guards["Service"];
  private readonly vapid: VapidConfig;

  constructor(
    private readonly domain: DomainRuntime,
    sql: SqlStorage,
    guards: Guards["Service"],
    vapid: VapidConfig = {},
  ) {
    this.sql = sql;
    this.guards = guards;
    this.vapid = vapid;
  }

  subscribe(endpoint: string, p256dh: string, auth: string, label = ""): PushSubscriptionRecord {
    const now = Date.now();
    this.sql.exec(
      `INSERT INTO tock_push_subs (endpoint, p256dh, auth, created_at, label, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET
         p256dh = excluded.p256dh,
         auth = excluded.auth,
         label = excluded.label,
         last_seen_at = excluded.last_seen_at`,
      endpoint,
      p256dh,
      auth,
      now,
      label,
      now,
    );
    return { endpoint, p256dh, auth, createdAt: now };
  }

  listDevices(seen?: string): PushDevice[] {
    if (seen !== undefined) {
      this.sql.exec(`UPDATE tock_push_subs SET last_seen_at = ? WHERE endpoint = ?`, Date.now(), seen);
    }
    return this.sql
      .exec(
        `SELECT endpoint, label, created_at, last_seen_at, last_delivered_at, failed_at
         FROM tock_push_subs ORDER BY created_at DESC`,
      )
      .toArray()
      .map((r) => ({
        endpoint: String(r.endpoint),
        label: String(r.label),
        lastSeenAt: Number(r.last_seen_at ?? r.created_at),
        lastDeliveredAt: r.last_delivered_at === null ? null : Number(r.last_delivered_at),
        failedAt: r.failed_at === null ? null : Number(r.failed_at),
      }));
  }

  private recordDelivery(endpoint: string, column: "last_delivered_at" | "failed_at"): void {
    this.sql.exec(`UPDATE tock_push_subs SET ${column} = ? WHERE endpoint = ?`, Date.now(), endpoint);
  }

  unsubscribe(endpoint: string): boolean {
    return deleteReturningChanged(this.sql, `DELETE FROM tock_push_subs WHERE endpoint = ?`, endpoint);
  }

  listSubscriptions(): PushSubscriptionRecord[] {
    return this.sql
      .exec(
        `SELECT endpoint, p256dh, auth, created_at FROM tock_push_subs ORDER BY created_at DESC`,
      )
      .toArray()
      .map((r) => ({
        endpoint: String(r.endpoint),
        p256dh: String(r.p256dh),
        auth: String(r.auth),
        createdAt: Number(r.created_at),
      }));
  }

  enqueue(title: string, body: string, urgency: NotificationUrgency = "normal"): QueuedNotificationRecord {
    const id = crypto.randomUUID();
    const now = Date.now();
    this.sql.exec(
      `INSERT INTO tock_notification_queue (id, title, body, urgency, created_at) VALUES (?, ?, ?, ?, ?)`,
      id,
      title,
      body,
      urgency,
      now,
    );
    return { id, title, body, urgency, createdAt: now };
  }

  listQueued(): QueuedNotificationRecord[] {
    return this.sql
      .exec(`SELECT id, title, body, urgency, created_at FROM tock_notification_queue ORDER BY created_at ASC`)
      .toArray()
      .map((r) => ({
        id: String(r.id),
        title: String(r.title),
        body: String(r.body),
        urgency: (String(r.urgency) as NotificationUrgency) || "normal",
        createdAt: Number(r.created_at),
      }));
  }

  drainQueued(): QueuedNotificationRecord[] {
    const items = this.listQueued();
    if (items.length > 0) {
      this.sql.exec(`DELETE FROM tock_notification_queue`);
    }
    return items;
  }

  private async signVapidJwt(audience: string): Promise<string | null> {
    if (!this.vapid.publicKey || !this.vapid.privateKey) return null;
    const privateKey = this.vapid.privateKey;
    const subject = this.vapid.subject || "mailto:kiko@local";
    try {
      const pubBytes = base64UrlToBytes(this.vapid.publicKey);
      if (pubBytes.length !== 65 || pubBytes[0] !== 4) return null;
      const x = bytesToBase64Url(pubBytes.slice(1, 33));
      const y = bytesToBase64Url(pubBytes.slice(33, 65));
      const program = Effect.gen(function* () {
        const nowMs = yield* Clock.currentTimeMillis;
        const key = yield* Jwk.importPrivate(
          Redacted.make({ kty: "EC", crv: "P-256", x, y, d: privateKey } as const),
          "ES256",
        );
        const token = yield* Jwt.sign(
          VapidClaims,
          {
            aud: audience,
            exp: Math.floor(nowMs / 1000) + 12 * 3600,
            sub: subject,
          },
          key,
          { typ: "JWT" },
        );
        return Redacted.value(token);
      });
      return await Effect.runPromise(
        program.pipe(Effect.provide(vapidCryptoLayer), Effect.orElseSucceed(() => null)),
      );
    } catch {
      return null;
    }
  }

  async deliverOffline(
    title: string,
    body: string,
    urgency: NotificationUrgency = "normal",
    sessionId?: string,
  ): Promise<{ sent: number; failed: number }> {
    let sent = 0;
    let failed = 0;

    if (this.vapid.publicKey && this.vapid.privateKey) {
      const allSubs = this.listSubscriptions();
      const budget = this.domain.runSync(this.guards.recordSubrequest(0));
      const affordable = Math.max(0, Math.min(allSubs.length, budget.limit - budget.used));
      const subs =
        affordable > 0 && this.domain.runSync(this.guards.recordSubrequest(affordable)).allowed
          ? allSubs.slice(0, affordable)
          : [];

      if (subs.length > 0) {
        const payloadBytes = fitPushPayload(title, body, sessionId ? `/t/${sessionId}` : "/");
        const jwtByOrigin = new Map<string, Promise<string | null>>();
        const getJwt = (origin: string): Promise<string | null> => {
          let pending = jwtByOrigin.get(origin);
          if (!pending) {
            pending = this.signVapidJwt(origin);
            jwtByOrigin.set(origin, pending);
          }
          return pending;
        };

        const outcomes = await runSettledBounded(subs, 6, async (sub) => {
          const origin = new URL(sub.endpoint).origin;
          const jwt = await getJwt(origin);
          if (!jwt) return "skip" as const;
          const encrypted = await encryptWebPushPayload(
            { p256dh: sub.p256dh, auth: sub.auth },
            payloadBytes,
          );
          const res = await fetch(sub.endpoint, {
            redirect: "manual",
            method: "POST",
            headers: {
              TTL: "86400",
              Urgency: urgency === "urgent" ? "high" : urgency === "low" ? "low" : "normal",
              Authorization: `vapid t=${jwt}, k=${this.vapid.publicKey}`,
              "Content-Encoding": "aes128gcm",
              "Content-Type": "application/octet-stream",
            },
            body: encrypted,
          });
          if (res.status === 404 || res.status === 410) return "gone" as const;
          return res.ok ? ("ok" as const) : ("failed" as const);
        });

        for (let i = 0; i < outcomes.length; i++) {
          const sub = subs[i]!;
          const outcome = outcomes[i]!;
          if (!outcome.ok || outcome.value === "failed") {
            this.recordDelivery(sub.endpoint, "failed_at");
            failed += 1;
          } else if (outcome.value === "gone") {
            this.unsubscribe(sub.endpoint);
            failed += 1;
          } else if (outcome.value === "ok") {
            this.recordDelivery(sub.endpoint, "last_delivered_at");
            sent += 1;
          } else {
            // "skip" (e.g. VAPID signing unavailable) counts as failed, never silently dropped.
            failed += 1;
          }
        }
      }
    }

    return { sent, failed };
  }
}
