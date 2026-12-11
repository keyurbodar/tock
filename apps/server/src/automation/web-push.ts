import { base64UrlToBytes, concatBytes } from "../lib/crypto.js";

const encoder = new TextEncoder();
const RECORD_SIZE = 4096;
const PAYLOAD_LIMIT = 3993;

/** The push message the service worker shows: title, body, and the path a tap opens. */
export function fitPushPayload(title: string, body: string, url = "/", ts = Date.now()): Uint8Array {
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

/** RFC 8291 aes128gcm encryption of one push message for a subscriber's keys. */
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
