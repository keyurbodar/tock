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

async function decryptSecret(stored: string, masterKey?: string): Promise<string> {
  if (stored.startsWith("plain:")) return stored.slice("plain:".length);
  const secret = masterKey?.trim();
  if (!secret || !stored.startsWith("v1:")) return stored;
  const parts = stored.split(":");
  if (parts.length !== 3) return stored;
  const iv = base64ToBytes(parts[1]!);
  const cipher = base64ToBytes(parts[2]!);
  const key = await deriveAesKey(secret);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, cipher);
  return new TextDecoder().decode(plain);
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
         cf_refresh_token_enc = COALESCE(excluded.cf_refresh_token_enc, user_backends.cf_refresh_token_enc),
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
