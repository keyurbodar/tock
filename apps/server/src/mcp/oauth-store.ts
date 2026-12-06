import { constantTimeEqual } from "../auth/auth.js";

export type McpScope = "read" | "write";
export type OAuthEnvelopeKind = "client" | "code" | "token";

const ENVELOPE_TAG: Record<OAuthEnvelopeKind, string> = {
  client: "k",
  code: "c",
  token: "t",
};

export interface OAuthClientRecord {
  readonly clientId: string;
  readonly clientName: string;
  readonly redirectUris: readonly string[];
  readonly createdAt: number;
}

export interface OAuthTokenRecord {
  readonly tokenHash: string;
  readonly clientId: string;
  readonly owner: string;
  readonly scope: McpScope;
  readonly label: string;
  readonly createdAt: number;
  readonly expiresAt: number;
}

export type OAuthGrantView = Omit<OAuthTokenRecord, "tokenHash"> & { readonly id: string };

export type OAuthExchangeResult =
  | {
      readonly ok: true;
      readonly accessToken: string;
      readonly owner: string;
      readonly scope: McpScope;
      readonly expiresIn: number;
    }
  | { readonly ok: false; readonly error: string };

const OAUTH_ROUTE_KEY_DOMAIN = "tock-oauth-route-v1:";

function base64UrlEncode(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlDecode(str: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(str)) return null;
  try {
    const padded =
      str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

async function importRouteKey(secret: string): Promise<CryptoKey> {
  if (!secret.trim()) {
    throw new Error("oauth_signing_key_required");
  }
  const raw = new TextEncoder().encode(`${OAUTH_ROUTE_KEY_DOMAIN}${secret}`);
  return crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
}

export async function signOAuthEnvelope(
  kind: OAuthEnvelopeKind,
  owner: string,
  value: string,
  secret: string,
): Promise<string> {
  const tag = ENVELOPE_TAG[kind];
  const key = await importRouteKey(secret);
  const bodyB64 = base64UrlEncode(new TextEncoder().encode(JSON.stringify([owner, value])));
  const sig = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${tag}:${bodyB64}`),
  );
  return `tock_${tag}_${bodyB64}.${base64UrlEncode(new Uint8Array(sig))}`;
}

export async function verifyOAuthEnvelope(
  expectedKind: OAuthEnvelopeKind,
  token: string,
  secret: string,
): Promise<{ readonly owner: string; readonly value: string } | null> {
  if (!secret.trim()) return null;
  const tag = ENVELOPE_TAG[expectedKind];
  const prefix = `tock_${tag}_`;
  if (!token.startsWith(prefix)) return null;
  const rest = token.slice(prefix.length);
  const dot = rest.indexOf(".");
  if (dot <= 0 || dot !== rest.lastIndexOf(".")) return null;
  const bodyB64 = rest.slice(0, dot);
  const sigB64 = rest.slice(dot + 1);
  if (!bodyB64 || !sigB64) return null;
  const key = await importRouteKey(secret);
  const expectedSig = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${tag}:${bodyB64}`),
  );
  if (!constantTimeEqual(sigB64, base64UrlEncode(new Uint8Array(expectedSig)))) return null;
  const bytes = base64UrlDecode(bodyB64);
  if (!bytes) return null;
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (
      !Array.isArray(parsed) ||
      parsed.length !== 2 ||
      typeof parsed[0] !== "string" ||
      typeof parsed[1] !== "string" ||
      !parsed[0] ||
      !parsed[1]
    ) {
      return null;
    }
    return { owner: parsed[0], value: parsed[1] };
  } catch {
    return null;
  }
}

export async function sha256Base64Url(input: string): Promise<string> {
  const bytes = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input)),
  );
  return base64UrlEncode(bytes);
}

function randomToken(bytes = 32): string {
  return base64UrlEncode(crypto.getRandomValues(new Uint8Array(bytes)));
}

export class McpOAuthStore {
  private readonly sql: SqlStorage;

  constructor(sql: SqlStorage) {
    this.sql = sql;
  }

  registerClient(input: { clientName: string; redirectUris: string[] }): OAuthClientRecord {
    if (!Array.isArray(input.redirectUris) || input.redirectUris.length === 0) {
      throw new Error("redirect_uris_required");
    }
    for (const uri of input.redirectUris) {
      const parsed = new URL(uri);
      const isLocal = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
      if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLocal)) {
        throw new Error(`invalid_redirect_uri:${uri}`);
      }
    }
    const clientId = `tock_${randomToken(12)}`;
    const now = Date.now();
    const clientName = input.clientName.trim().slice(0, 80) || "MCP Client";
    this.sql.exec(
      `INSERT INTO oauth_clients (client_id, client_name, redirect_uris_json, created_at) VALUES (?, ?, ?, ?)`,
      clientId,
      clientName,
      JSON.stringify(input.redirectUris),
      now,
    );
    return { clientId, clientName, redirectUris: input.redirectUris, createdAt: now };
  }

  getClient(clientId: string): OAuthClientRecord | null {
    const row = this.sql
      .exec<{
        client_id: string;
        client_name: string;
        redirect_uris_json: string;
        created_at: number;
      }>(
        `SELECT client_id, client_name, redirect_uris_json, created_at FROM oauth_clients WHERE client_id = ?`,
        clientId,
      )
      .toArray()[0];
    if (!row) return null;
    return {
      clientId: String(row.client_id),
      clientName: String(row.client_name),
      redirectUris: JSON.parse(String(row.redirect_uris_json)) as string[],
      createdAt: Number(row.created_at),
    };
  }

  async issueCode(input: {
    clientId: string;
    owner: string;
    redirectUri: string;
    codeChallenge: string;
    scope: McpScope;
    label: string;
  }): Promise<string> {
    const code = randomToken(24);
    const codeHash = await sha256Base64Url(code);
    const expiresAt = Date.now() + 5 * 60_000;
    this.sql.exec(`DELETE FROM oauth_codes WHERE expires_at <= ?`, Date.now());
    this.sql.exec(
      `INSERT INTO oauth_codes (code_hash, client_id, owner, redirect_uri, code_challenge, scope, label, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      codeHash,
      input.clientId,
      input.owner,
      input.redirectUri,
      input.codeChallenge,
      input.scope,
      input.label.slice(0, 80),
      expiresAt,
    );
    return code;
  }

  async exchangeCode(input: {
    code: string;
    clientId: string;
    redirectUri: string;
    codeVerifier: string;
  }): Promise<OAuthExchangeResult> {
    const codeHash = await sha256Base64Url(input.code);
    const row = this.sql
      .exec<{
        client_id: string;
        owner: string;
        redirect_uri: string;
        code_challenge: string;
        scope: string;
        label: string;
        expires_at: number;
      }>(`SELECT * FROM oauth_codes WHERE code_hash = ?`, codeHash)
      .toArray()[0];
    if (!row) return { ok: false, error: "invalid_grant" };
    this.sql.exec(`DELETE FROM oauth_codes WHERE code_hash = ?`, codeHash);
    if (Number(row.expires_at) <= Date.now()) return { ok: false, error: "invalid_grant" };
    if (
      String(row.client_id) !== input.clientId ||
      String(row.redirect_uri) !== input.redirectUri
    ) {
      return { ok: false, error: "invalid_grant" };
    }
    const computedChallenge = await sha256Base64Url(input.codeVerifier);
    if (computedChallenge !== String(row.code_challenge)) {
      return { ok: false, error: "invalid_grant" };
    }
    const accessToken = `tock_at_${randomToken(32)}`;
    const tokenHash = await sha256Base64Url(accessToken);
    const now = Date.now();
    const ttlMs = 30 * 86_400_000;
    const scope: McpScope = row.scope === "write" ? "write" : "read";
    const owner = String(row.owner);
    this.sql.exec(
      `INSERT INTO oauth_tokens (token_hash, client_id, owner, scope, label, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      tokenHash,
      input.clientId,
      owner,
      scope,
      String(row.label),
      now,
      now + ttlMs,
    );
    return { ok: true, accessToken, owner, scope, expiresIn: Math.floor(ttlMs / 1000) };
  }

  async verifyToken(accessToken: string): Promise<OAuthTokenRecord | null> {
    const tokenHash = await sha256Base64Url(accessToken);
    const row = this.sql
      .exec<{
        token_hash: string;
        client_id: string;
        owner: string;
        scope: string;
        label: string;
        created_at: number;
        expires_at: number;
      }>(`SELECT * FROM oauth_tokens WHERE token_hash = ?`, tokenHash)
      .toArray()[0];
    if (!row) return null;
    if (Number(row.expires_at) <= Date.now()) {
      this.sql.exec(`DELETE FROM oauth_tokens WHERE token_hash = ?`, tokenHash);
      return null;
    }
    return {
      tokenHash: String(row.token_hash),
      clientId: String(row.client_id),
      owner: String(row.owner),
      scope: row.scope === "write" ? "write" : "read",
      label: String(row.label),
      createdAt: Number(row.created_at),
      expiresAt: Number(row.expires_at),
    };
  }

  listGrants(owner: string): OAuthGrantView[] {
    const now = Date.now();
    const rows = this.sql
      .exec<{
        token_hash: string;
        client_id: string;
        owner: string;
        scope: string;
        label: string;
        created_at: number;
        expires_at: number;
      }>(
        `SELECT * FROM oauth_tokens WHERE owner = ? AND expires_at > ? ORDER BY created_at DESC`,
        owner,
        now,
      )
      .toArray();
    return rows.map((r) => ({
      id: String(r.token_hash).slice(0, 16),
      clientId: String(r.client_id),
      owner: String(r.owner),
      scope: r.scope === "write" ? "write" : "read",
      label: String(r.label),
      createdAt: Number(r.created_at),
      expiresAt: Number(r.expires_at),
    }));
  }

  revokeGrant(owner: string, grantId: string): boolean {
    const trimmed = grantId.trim();
    if (trimmed.length !== 16) return false;
    return (
      this.sql.exec(
        `DELETE FROM oauth_tokens WHERE owner = ? AND substr(token_hash, 1, 16) = ?`,
        owner,
        trimmed,
      ).rowsWritten > 0
    );
  }
}
