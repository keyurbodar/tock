export interface UserBackendRecord {
  readonly clerkUserId: string;
  readonly backendOrigin: string;
  readonly accessKey: string;
  readonly cfAccountId: string | null;
  readonly cfSubdomain: string | null;
  readonly workerName: string | null;
  readonly cfRefreshToken?: string | null;
  readonly r2Enabled: boolean;
  readonly maxFileBytes: number;
  readonly deployedVersion: string;
  readonly updatedAt: number;
}

let schemaEnsured = false;

const DEPLOY_EVENTS_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

/** Column definitions used both for CREATE TABLE and ALTER TABLE backfills of legacy DBs. */
const USER_BACKENDS_COLUMNS: ReadonlyArray<readonly [string, string]> = [
  ["clerk_user_id", "TEXT"],
  ["backend_origin", "TEXT NOT NULL DEFAULT ''"],
  ["access_key_enc", "TEXT NOT NULL DEFAULT ''"],
  ["cf_account_id", "TEXT"],
  ["cf_subdomain", "TEXT"],
  ["worker_name", "TEXT"],
  ["cf_refresh_token_enc", "TEXT"],
  ["r2_enabled", "INTEGER NOT NULL DEFAULT 0"],
  ["max_file_bytes", "INTEGER NOT NULL DEFAULT 4194304"],
  ["deployed_version", "TEXT NOT NULL DEFAULT '0.1.0'"],
  ["updated_at", "INTEGER NOT NULL DEFAULT 0"],
];

const DEPLOY_EVENTS_COLUMNS: ReadonlyArray<readonly [string, string]> = [
  ["id", "INTEGER"],
  ["clerk_user_id", "TEXT NOT NULL DEFAULT ''"],
  ["action", "TEXT NOT NULL DEFAULT ''"],
  ["ok", "INTEGER NOT NULL DEFAULT 0"],
  ["fault", "TEXT"],
  ["detail", "TEXT"],
  ["duration_ms", "INTEGER NOT NULL DEFAULT 0"],
  ["created_at", "INTEGER NOT NULL DEFAULT 0"],
];

async function ensureColumns(
  db: D1Database,
  table: string,
  columns: ReadonlyArray<readonly [string, string]>,
): Promise<void> {
  const existing = await db.prepare(`PRAGMA table_info(${table})`).all<{ readonly name: string }>();
  const present = new Set((existing.results ?? []).map((row) => row.name));
  for (const [name, definition] of columns) {
    if (!present.has(name)) {
      await db.prepare(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`).run();
    }
  }
}

async function ensureDbSchema(db: D1Database): Promise<void> {
  if (schemaEnsured) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS user_backends (
        clerk_user_id TEXT PRIMARY KEY,
        backend_origin TEXT NOT NULL,
        access_key_enc TEXT NOT NULL,
        cf_account_id TEXT,
        cf_subdomain TEXT,
        worker_name TEXT,
        cf_refresh_token_enc TEXT,
        r2_enabled INTEGER NOT NULL DEFAULT 0,
        max_file_bytes INTEGER NOT NULL DEFAULT 4194304,
        deployed_version TEXT NOT NULL DEFAULT '0.1.0',
        updated_at INTEGER NOT NULL
      )`,
    )
    .run();
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS deploy_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        clerk_user_id TEXT NOT NULL,
        action TEXT NOT NULL,
        ok INTEGER NOT NULL,
        fault TEXT,
        detail TEXT,
        duration_ms INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      )`,
    )
    .run();
  // Idempotent backfill for databases created by older schemas that may be
  // missing columns the current CREATE TABLE definition includes.
  await ensureColumns(db, "user_backends", USER_BACKENDS_COLUMNS);
  await ensureColumns(db, "deploy_events", DEPLOY_EVENTS_COLUMNS);
  // Prune deploy telemetry older than 90 days so the table cannot grow unbounded.
  try {
    await db
      .prepare("DELETE FROM deploy_events WHERE created_at < ?1")
      .bind(Date.now() - DEPLOY_EVENTS_RETENTION_MS)
      .run();
  } catch {
    // Retention pruning must never break request handling.
  }
  schemaEnsured = true;
}

async function deriveAesKey(masterKey: string): Promise<CryptoKey> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`kiko-cp-key:${masterKey}`));
  return crypto.subtle.importKey("raw", hash, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function encryptSecret(plaintext: string, masterKey?: string): Promise<string> {
  const secret = masterKey?.trim();
  if (!secret) return `plain:${plaintext}`;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(secret);
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(plaintext)),
  );
  return `v1:${bytesToBase64(iv)}:${bytesToBase64(cipher)}`;
}

/** Thrown when a stored secret cannot be decrypted (bad shape, missing key, or auth failure). */
// @effect-diagnostics extendsNativeError:off
export class SecretDecryptionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SecretDecryptionError";
  }
}

/**
 * Strict `v1:<iv-b64>:<cipher-b64>` validation: exactly 3 parts, non-empty
 * base64 segments, a 12-byte (96-bit) IV, and a ciphertext at least as long
 * as the 16-byte GCM auth tag.
 */
function parseV1Secret(stored: string): { readonly iv: Uint8Array<ArrayBuffer>; readonly cipher: Uint8Array<ArrayBuffer> } {
  const parts = stored.split(":");
  if (parts.length !== 3 || parts[0] !== "v1" || !parts[1] || !parts[2]) {
    throw new SecretDecryptionError("Malformed encrypted secret: expected v1:<iv>:<ciphertext>");
  }
  let iv: Uint8Array<ArrayBuffer>;
  let cipher: Uint8Array<ArrayBuffer>;
  try {
    iv = base64ToBytes(parts[1]);
    cipher = base64ToBytes(parts[2]);
  } catch {
    throw new SecretDecryptionError("Malformed encrypted secret: iv/ciphertext is not valid base64");
  }
  if (iv.byteLength !== 12) {
    throw new SecretDecryptionError("Malformed encrypted secret: iv must be 12 bytes");
  }
  if (cipher.byteLength < 16) {
    throw new SecretDecryptionError("Malformed encrypted secret: ciphertext too short");
  }
  return { iv, cipher };
}

async function decryptSecret(stored: string, masterKey?: string): Promise<string> {
  const secret = masterKey?.trim();
  if (stored.startsWith("plain:")) {
    // Backward-compat for secrets stored before CONTROL_PLANE_MASTER_KEY was
    // provisioned. Never surprise-break prod, but make the exposure visible.
    if (!secret) {
      console.warn(
        "[kiko-control-plane] plaintext (plain:) secret read while CONTROL_PLANE_MASTER_KEY is unset; provision the master key and redeploy/upgrade to re-encrypt secrets",
      );
    }
    return stored.slice("plain:".length);
  }
  if (stored.startsWith("v1:")) {
    if (!secret) {
      throw new SecretDecryptionError(
        "Encrypted secret cannot be decrypted: CONTROL_PLANE_MASTER_KEY is not configured",
      );
    }
    const { iv, cipher } = parseV1Secret(stored);
    try {
      const key = await deriveAesKey(secret);
      const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, cipher);
      return new TextDecoder().decode(plain);
    } catch (err) {
      if (err instanceof SecretDecryptionError) throw err;
      throw new SecretDecryptionError("Encrypted secret decryption failed (wrong key or corrupt ciphertext)");
    }
  }
  if (!secret) {
    // Legacy raw plaintext values predating the plain:/v1: prefixes.
    console.warn("[kiko-control-plane] legacy unprefixed secret read while CONTROL_PLANE_MASTER_KEY is unset");
    return stored;
  }
  throw new SecretDecryptionError("Unrecognized stored secret format");
}

export async function getUserBackend(
  db: D1Database,
  clerkUserId: string,
  masterKey?: string,
): Promise<UserBackendRecord | null> {
  await ensureDbSchema(db);
  const row = await db
    .prepare(
      `SELECT clerk_user_id, backend_origin, access_key_enc, cf_account_id, cf_subdomain, worker_name,
              cf_refresh_token_enc, r2_enabled, max_file_bytes, deployed_version, updated_at
       FROM user_backends WHERE clerk_user_id = ?1`,
    )
    .bind(clerkUserId)
    .first<{
      clerk_user_id: string;
      backend_origin: string;
      access_key_enc: string;
      cf_account_id: string | null;
      cf_subdomain: string | null;
      worker_name: string | null;
      cf_refresh_token_enc: string | null;
      r2_enabled: number;
      max_file_bytes: number;
      deployed_version: string;
      updated_at: number;
    }>();

  if (!row) return null;
  const accessKey = await decryptSecret(row.access_key_enc, masterKey);
  const cfRefreshToken = row.cf_refresh_token_enc
    ? await decryptSecret(row.cf_refresh_token_enc, masterKey)
    : null;
  return {
    clerkUserId: row.clerk_user_id,
    backendOrigin: row.backend_origin,
    accessKey,
    cfAccountId: row.cf_account_id,
    cfSubdomain: row.cf_subdomain,
    workerName: row.worker_name,
    cfRefreshToken,
    r2Enabled: row.r2_enabled === 1,
    maxFileBytes: row.max_file_bytes,
    deployedVersion: row.deployed_version,
    updatedAt: row.updated_at,
  };
}

export async function upsertUserBackend(
  db: D1Database,
  record: UserBackendRecord,
  masterKey?: string,
): Promise<void> {
  await ensureDbSchema(db);
  const enc = await encryptSecret(record.accessKey, masterKey);
  const refreshEnc = record.cfRefreshToken ? await encryptSecret(record.cfRefreshToken, masterKey) : null;
  // A refresh token is scoped to one Cloudflare account: on an account switch
  // with no replacement token, explicitly clear the stored token instead of
  // COALESCE-keeping the previous account's token.
  let clearRefreshOnAccountSwitch = false;
  if (!refreshEnc && record.cfAccountId) {
    const existingRow = await db
      .prepare("SELECT cf_account_id FROM user_backends WHERE clerk_user_id = ?1")
      .bind(record.clerkUserId)
      .first<{ readonly cf_account_id: string | null }>();
    clearRefreshOnAccountSwitch =
      existingRow !== null && existingRow !== undefined && existingRow.cf_account_id !== record.cfAccountId;
  }
  const refreshTokenSql = clearRefreshOnAccountSwitch
    ? "excluded.cf_refresh_token_enc"
    : "COALESCE(excluded.cf_refresh_token_enc, user_backends.cf_refresh_token_enc)";
  await db
    .prepare(
      `INSERT INTO user_backends (
         clerk_user_id, backend_origin, access_key_enc, cf_account_id, cf_subdomain,
         worker_name, cf_refresh_token_enc, r2_enabled, max_file_bytes, deployed_version, updated_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
       ON CONFLICT(clerk_user_id) DO UPDATE SET
         backend_origin = excluded.backend_origin,
         access_key_enc = excluded.access_key_enc,
         cf_account_id = excluded.cf_account_id,
         cf_subdomain = excluded.cf_subdomain,
         worker_name = excluded.worker_name,
         cf_refresh_token_enc = ${refreshTokenSql},
         r2_enabled = excluded.r2_enabled,
         max_file_bytes = excluded.max_file_bytes,
         deployed_version = excluded.deployed_version,
         updated_at = excluded.updated_at`,
    )
    .bind(
      record.clerkUserId,
      record.backendOrigin,
      enc,
      record.cfAccountId,
      record.cfSubdomain,
      record.workerName,
      refreshEnc,
      record.r2Enabled ? 1 : 0,
      record.maxFileBytes,
      record.deployedVersion,
      record.updatedAt,
    )
    .run();
}

/**
 * Persist a freshly rotated Cloudflare OAuth refresh token immediately,
 * before attempting a deploy, so a deploy failure can never strand the
 * rotated (and now-invalidated predecessor) token. No-op when the user has
 * no stored backend row yet. When `cfAccountId` is given it is stored
 * alongside the token so the token is never paired with another account.
 */
export async function persistCfRefreshToken(
  db: D1Database,
  clerkUserId: string,
  cfRefreshToken: string,
  masterKey?: string,
  cfAccountId?: string | null,
): Promise<void> {
  await ensureDbSchema(db);
  const refreshEnc = await encryptSecret(cfRefreshToken, masterKey);
  if (cfAccountId !== undefined) {
    await db
      .prepare(
        "UPDATE user_backends SET cf_refresh_token_enc = ?2, cf_account_id = ?3 WHERE clerk_user_id = ?1",
      )
      .bind(clerkUserId, refreshEnc, cfAccountId)
      .run();
  } else {
    await db
      .prepare("UPDATE user_backends SET cf_refresh_token_enc = ?2 WHERE clerk_user_id = ?1")
      .bind(clerkUserId, refreshEnc)
      .run();
  }
}

export async function deleteUserBackend(db: D1Database, clerkUserId: string): Promise<void> {
  await ensureDbSchema(db);
  await db.prepare("DELETE FROM user_backends WHERE clerk_user_id = ?1").bind(clerkUserId).run();
}

export async function recordDeployEvent(
  db: D1Database,
  event: {
    readonly clerkUserId: string;
    readonly action: "connect" | "deploy" | "upgrade";
    readonly ok: boolean;
    readonly fault?: "user" | "platform" | null;
    readonly detail?: string | null;
    readonly durationMs: number;
  },
): Promise<void> {
  try {
    await ensureDbSchema(db);
    const cleanDetail = event.detail ? event.detail.replace(/\s+/g, " ").trim().slice(0, 240) : null;
    await db
      .prepare(
        `INSERT INTO deploy_events (clerk_user_id, action, ok, fault, detail, duration_ms, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
      )
      .bind(
        event.clerkUserId,
        event.action,
        event.ok ? 1 : 0,
        event.fault ?? null,
        cleanDetail,
        Math.max(0, Math.round(event.durationMs)),
        Date.now(),
      )
      .run();
  } catch {
    // Telemetry must never break a live deploy request.
  }
}
