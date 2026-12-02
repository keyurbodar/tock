import { DurableObject } from "cloudflare:workers";
import type { Env } from "../types.js";

export type McpScope = "read" | "write";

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

export async function sha256Base64Url(input: string): Promise<string> {
  const bytes = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input)),
  );
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function randomToken(bytes = 32): string {
  const arr = crypto.getRandomValues(new Uint8Array(bytes));
  let bin = "";
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]!);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export class OAuthStore extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS oauth_clients (
      client_id TEXT PRIMARY KEY,
      client_name TEXT NOT NULL,
      redirect_uris_json TEXT NOT NULL,
      created_at INTEGER NOT NULL
    )`);
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS oauth_codes (
      code_hash TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      owner TEXT NOT NULL,
      redirect_uri TEXT NOT NULL,
      code_challenge TEXT NOT NULL,
      scope TEXT NOT NULL,
      label TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    )`);
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS oauth_tokens (
      token_hash TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      owner TEXT NOT NULL,
      scope TEXT NOT NULL,
      label TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    )`);
  }

  registerClient(input: {
    clientName: string;
    redirectUris: string[];
  }): OAuthClientRecord {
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
    this.ctx.storage.sql.exec(
      `INSERT INTO oauth_clients (client_id, client_name, redirect_uris_json, created_at) VALUES (?, ?, ?, ?)`,
      clientId,
      clientName,
      JSON.stringify(input.redirectUris),
      now,
    );
    return { clientId, clientName, redirectUris: input.redirectUris, createdAt: now };
  }

  getClient(clientId: string): OAuthClientRecord | null {
    const row = this.ctx.storage.sql
      .exec<{ client_id: string; client_name: string; redirect_uris_json: string; created_at: number }>(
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
    this.ctx.storage.sql.exec(`DELETE FROM oauth_codes WHERE expires_at <= ?`, Date.now());
    this.ctx.storage.sql.exec(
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
  }): Promise<{ accessToken: string; scope: McpScope; expiresIn: number } | { error: string }> {
    const codeHash = await sha256Base64Url(input.code);
    const row = this.ctx.storage.sql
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
    if (!row) return { error: "invalid_grant" };
    this.ctx.storage.sql.exec(`DELETE FROM oauth_codes WHERE code_hash = ?`, codeHash);
    if (Number(row.expires_at) <= Date.now()) return { error: "invalid_grant" };
    if (String(row.client_id) !== input.clientId || String(row.redirect_uri) !== input.redirectUri) {
      return { error: "invalid_grant" };
    }
    const computedChallenge = await sha256Base64Url(input.codeVerifier);
    if (computedChallenge !== String(row.code_challenge)) {
      return { error: "invalid_grant" };
    }
    const accessToken = `tock_at_${randomToken(32)}`;
    const tokenHash = await sha256Base64Url(accessToken);
    const now = Date.now();
    const ttlMs = 30 * 86_400_000;
    const scope: McpScope = row.scope === "write" ? "write" : "read";
    this.ctx.storage.sql.exec(
      `INSERT INTO oauth_tokens (token_hash, client_id, owner, scope, label, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      tokenHash,
      input.clientId,
      String(row.owner),
      scope,
      String(row.label),
      now,
      now + ttlMs,
    );
    return { accessToken, scope, expiresIn: Math.floor(ttlMs / 1000) };
  }

  async verifyToken(accessToken: string): Promise<OAuthTokenRecord | null> {
    const tokenHash = await sha256Base64Url(accessToken);
    const row = this.ctx.storage.sql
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
      this.ctx.storage.sql.exec(`DELETE FROM oauth_tokens WHERE token_hash = ?`, tokenHash);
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

  listGrants(owner: string): Array<Omit<OAuthTokenRecord, "tokenHash"> & { id: string }> {
    const now = Date.now();
    const rows = this.ctx.storage.sql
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

  revokeGrant(owner: string, idPrefix: string): boolean {
    const rows = this.ctx.storage.sql
      .exec<{ token_hash: string }>(
        `SELECT token_hash FROM oauth_tokens WHERE owner = ? AND token_hash LIKE ?`,
        owner,
        `${idPrefix}%`,
      )
      .toArray();
    if (rows.length === 0) return false;
    for (const r of rows) {
      this.ctx.storage.sql.exec(`DELETE FROM oauth_tokens WHERE token_hash = ?`, r.token_hash);
    }
    return true;
  }
}
