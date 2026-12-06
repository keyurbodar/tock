import { base64ToBytes, bytesToBase64, sha256Bytes } from "../lib/crypto.js";
import { runBounded } from "../lib/effect.js";
import { deleteReturningChanged } from "../lib/sql.js";
import type { SecretMeta } from "../types.js";

const SECRET_TEMPLATE_RE = /\{\{secret:([a-zA-Z0-9_.-]+)\}\}/g;
const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();

export function normalizeSecretOrigin(origin: string): string {
  const trimmed = origin.trim();
  if (!trimmed) return "";
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid secret origin: "${origin}". Expected https://host`);
  }
  if (parsed.protocol !== "https:") {
    throw new Error(`Secret origin must use https:// (got "${parsed.protocol}")`);
  }
  return parsed.origin;
}

interface CachedSecret {
  readonly value: string;
  readonly origin: string;
  readonly needles: readonly string[];
}

function buildCachedSecret(value: string, origin: string): CachedSecret {
  const needles: string[] = [];
  if (value.length >= 6) {
    needles.push(value);
    const urlEncoded = encodeURIComponent(value);
    if (urlEncoded !== value) needles.push(urlEncoded);
    const b64 = bytesToBase64(utf8Encoder.encode(value));
    if (b64.length >= 8 && b64 !== value) needles.push(b64);
  }
  return { value, origin, needles };
}

export class Vault {
  private readonly sql: SqlStorage;
  private readonly masterSecret: string;
  private keyPromise: Promise<CryptoKey> | null = null;
  private plainCache: Map<string, CachedSecret> | null = null;
  private cacheWarmPromise: Promise<Map<string, CachedSecret>> | null = null;
  private cacheEpoch = 0;

  constructor(sql: SqlStorage, masterSecret: string) {
    this.sql = sql;
    this.masterSecret = masterSecret;
  }

  private getKey(): Promise<CryptoKey> {
    if (!this.keyPromise) {
      const secret = this.masterSecret.trim();
      if (!secret) {
        return Promise.reject(new Error("VAULT_MASTER_KEY is required"));
      }
      this.keyPromise = (async () => {
        const digest = await sha256Bytes(secret);
        return crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, [
          "encrypt",
          "decrypt",
        ]);
      })();
      this.keyPromise.catch(() => {
        this.keyPromise = null;
      });
    }
    return this.keyPromise;
  }

  async set(
    name: string,
    value: string,
    description = "",
    scopes = "",
    origin = "",
  ): Promise<void> {
    const normalizedOrigin = normalizeSecretOrigin(origin);
    const key = await this.getKey();
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      key,
      utf8Encoder.encode(value),
    );
    const now = Date.now();
    this.sql.exec(
      `INSERT INTO tock_secrets (name, description, scopes, origin, ciphertext_b64, iv_b64, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(name) DO UPDATE SET
         description = excluded.description,
         scopes = excluded.scopes,
         origin = excluded.origin,
         ciphertext_b64 = excluded.ciphertext_b64,
         iv_b64 = excluded.iv_b64,
         updated_at = excluded.updated_at`,
      name,
      description,
      scopes,
      normalizedOrigin,
      bytesToBase64(new Uint8Array(ct)),
      bytesToBase64(iv),
      now,
    );
    this.cacheEpoch += 1;
    if (this.plainCache) {
      this.plainCache.set(name, buildCachedSecret(value, normalizedOrigin));
    } else {
      this.cacheWarmPromise = null;
    }
  }

  async update(
    name: string,
    changes: { rename?: string; value?: string; description?: string; origin?: string },
  ): Promise<void> {
    const find = (key: string) =>
      this.sql
        .exec(`SELECT description, scopes, origin FROM tock_secrets WHERE name = ?`, key)
        .toArray()[0];
    const row = find(name);
    if (!row) throw new Error(`secret_not_found:${name}`);
    const target = changes.rename ?? name;
    if (target !== name && find(target)) throw new Error(`secret_exists:${target}`);
    const stored = String(row.origin ?? "");
    const origin = changes.origin === undefined ? stored : normalizeSecretOrigin(changes.origin);
    const description = changes.description ?? String(row.description ?? "");
    if (changes.value === undefined) {
      if (origin !== stored) throw new Error("secret_value_required_for_origin_change");
      this.sql.exec(
        `UPDATE tock_secrets SET name = ?, description = ?, updated_at = ? WHERE name = ?`,
        target,
        description,
        Date.now(),
        name,
      );
      this.cacheEpoch += 1;
      const cached = this.plainCache?.get(name);
      if (cached && target !== name) {
        this.plainCache?.set(target, cached);
        this.plainCache?.delete(name);
      } else if (!this.plainCache) {
        this.cacheWarmPromise = null;
      }
      return;
    }
    await this.set(target, changes.value, description, String(row.scopes ?? ""), origin);
    if (target !== name) this.delete(name);
  }

  delete(name: string): boolean {
    const removed = deleteReturningChanged(
      this.sql,
      `DELETE FROM tock_secrets WHERE name = ?`,
      name,
    );
    if (removed) {
      this.cacheEpoch += 1;
      this.plainCache?.delete(name);
      if (!this.plainCache) this.cacheWarmPromise = null;
    }
    return removed;
  }

  listMeta(): SecretMeta[] {
    const rows = this.sql
      .exec(
        `SELECT name, description, scopes, origin, updated_at FROM tock_secrets ORDER BY name ASC`,
      )
      .toArray();
    return rows.map((r) => ({
      name: String(r.name),
      description: String(r.description ?? ""),
      scopes: String(r.scopes ?? ""),
      origin: String(r.origin ?? ""),
      updatedAt: Number(r.updated_at),
    }));
  }

  private async decryptRow(r: Record<string, SqlStorageValue>, key: CryptoKey): Promise<CachedSecret> {
    const pt = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: base64ToBytes(String(r.iv_b64)) },
      key,
      base64ToBytes(String(r.ciphertext_b64)),
    );
    return buildCachedSecret(utf8Decoder.decode(pt), String(r.origin ?? ""));
  }

  /** Single-flight cache warm decrypting all vault rows in parallel via Effect.forEach. */
  private ensureCache(): Promise<Map<string, CachedSecret>> {
    if (this.plainCache) return Promise.resolve(this.plainCache);
    if (this.cacheWarmPromise) return this.cacheWarmPromise;
    const epoch = this.cacheEpoch;
    let pending: Promise<Map<string, CachedSecret>> | null = null;
    pending = (async (): Promise<Map<string, CachedSecret>> => {
      try {
        const key = await this.getKey();
        const rows = this.sql
          .exec(`SELECT name, origin, ciphertext_b64, iv_b64 FROM tock_secrets`)
          .toArray();
        const decrypted = await runBounded(rows, "unbounded", async (r) => {
          try {
            return [String(r.name), await this.decryptRow(r, key)] as const;
          } catch {
            return null;
          }
        });
        if (epoch !== this.cacheEpoch) {
          if (this.cacheWarmPromise === pending) this.cacheWarmPromise = null;
          return this.ensureCache();
        }
        const cache = new Map<string, CachedSecret>();
        for (const entry of decrypted) {
          if (entry) cache.set(entry[0], entry[1]);
        }
        this.plainCache = cache;
        return cache;
      } finally {
        if (this.cacheWarmPromise === pending) this.cacheWarmPromise = null;
      }
    })();
    this.cacheWarmPromise = pending;
    return pending;
  }

  async resolve(name: string): Promise<string | undefined> {
    return (await this.ensureCache()).get(name)?.value;
  }

  async injectForUrl(targetUrl: string, input: string): Promise<string> {
    if (!input.includes("{{secret:")) return input;
    let parsed: URL;
    try {
      parsed = new URL(targetUrl);
    } catch {
      throw new Error("Invalid target URL for secret injection");
    }
    if (parsed.protocol !== "https:") {
      throw new Error("Secrets can only be injected into https:// requests");
    }
    const cache = await this.ensureCache();
    return input.replace(SECRET_TEMPLATE_RE, (match, name: string) => {
      const entry = cache.get(name);
      if (!entry) return match;
      if (!entry.origin) {
        throw new Error(
          `Secret "${name}" is not bound to an https:// origin and cannot be sent in HTTP requests`,
        );
      }
      if (entry.origin !== parsed.origin) {
        throw new Error(
          `Secret "${name}" is locked to ${entry.origin}, refusing to send to ${parsed.origin}`,
        );
      }
      return entry.value;
    });
  }

  async injectRecordForUrl(
    targetUrl: string,
    record: Record<string, string>,
  ): Promise<Record<string, string>> {
    const entries = Object.entries(record);
    if (entries.length === 0) return {};
    const needsSecret = entries.some(([, v]) => v.includes("{{secret:"));
    if (!needsSecret) return { ...record };
    await this.ensureCache();
    const out: Record<string, string> = {};
    for (const [k, v] of entries) {
      out[k] = await this.injectForUrl(targetUrl, v);
    }
    return out;
  }

  async redact(text: string): Promise<string> {
    if (!text) return text;
    const cache = await this.ensureCache();
    let result = text;
    for (const [name, { needles }] of cache.entries()) {
      if (needles.length === 0) continue;
      const replacement = `[REDACTED:${name}]`;
      for (const needle of needles) {
        if (result.includes(needle)) {
          result = result.split(needle).join(replacement);
        }
      }
    }
    return result;
  }

  renderManifest(): string {
    const metas = this.listMeta().filter((m) => m.origin);
    if (metas.length === 0) return "";
    return metas
      .map(
        (m) =>
          `- {{secret:${m.name}}} (origin: ${m.origin}${m.description ? `, ${m.description}` : ""})`,
      )
      .join("\n");
  }
}
