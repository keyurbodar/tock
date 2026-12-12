import { env } from "cloudflare:test";
import { kikoWsProtocols } from "@kiko/protocol";
import { describe, expect, it } from "vitest";
import worker from "../src/index.js";
import type { WorkerEnv as Env } from "../src/worker-env.js";

const KEY = "edge-contract-key";
const keyEnv = {
  ...(env as unknown as Env),
  DEV_ALLOW_ANON: "0",
  KIKO_ACCESS_KEY: KEY,
  EMAIL_OWNER: "edge-contracts@test",
  ACCESS_TEAM_DOMAIN: "",
  ACCESS_AUD: "",
} as Env;

const call = (path: string, init?: RequestInit, target: Env = keyEnv) =>
  worker.fetch(new Request(`https://kiko.local${path}`, init), target);

const timingMetrics = (res: Response) =>
  (res.headers.get("server-timing") ?? "").split(",").map((entry) => entry.trim().split(";")[0]);

describe("C1 protocol gate", () => {
  it("reports protocol 4 and the server version on /api/v1/health", async () => {
    const res = await call("/api/v1/health");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; protocol: number; version: string; capabilities: object };
    expect(body).toMatchObject({ ok: true, protocol: 4 });
    expect(body.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(body.capabilities).toHaveProperty("maxFileBytes");
  });
});

describe("HTTP body budgets", () => {
  it("advertises the R2 upload cap and applies the smaller inline limit", async () => {
    const withR2 = { ...keyEnv, FILES: {} as R2Bucket };
    expect(await (await call("/api/v1/health", {}, withR2)).json()).toMatchObject({ capabilities: { maxFileBytes: 30 * 1024 * 1024 } });
    const res = await call("/api/v1/files", {
      method: "POST", headers: { authorization: `Bearer ${KEY}` }, body: new Uint8Array(4 * 1024 * 1024 + 1),
    }, { ...keyEnv, FILES: undefined });
    expect(res.status).toBe(413);
    expect(await res.json()).toMatchObject({ error: "file_too_large", limit: 4 * 1024 * 1024 });
  });

  it("round trips a binary upload at the advertised inline limit", async () => {
    const target = { ...keyEnv, FILES: undefined };
    const headers = { authorization: `Bearer ${KEY}` };
    const bytes = new Uint8Array(4 * 1024 * 1024);
    bytes[bytes.length - 1] = 42;
    const uploaded = await call("/api/v1/files", { method: "POST", headers, body: bytes }, target);
    expect(uploaded.status).toBe(201);
    const { id } = (await uploaded.json()) as { id: string };
    const download = await call(`/api/v1/files/${id}`, { headers }, target);
    expect(download.status).toBe(200);
    const result = new Uint8Array(await download.arrayBuffer());
    expect(result.byteLength).toBe(bytes.byteLength);
    expect(result.every((value, i) => value === bytes[i])).toBe(true);
  });

  it("refuses oversized vitals before logging", async () => {
    expect((await call("/api/vitals", { method: "POST", body: "x".repeat(8193) })).status).toBe(413);
  });
});

describe("C2 WebSocket auth by subprotocol", () => {
  const upgrade = (protocols: string | null, extra: Record<string, string> = {}) =>
    call("/ws", {
      headers: { upgrade: "websocket", ...(protocols ? { "sec-websocket-protocol": protocols } : {}), ...extra },
    });

  it("upgrades with kiko.v4 + kiko.auth.<key> and selects kiko.v4", async () => {
    const res = await upgrade(kikoWsProtocols(KEY).join(", "));
    expect(res.status).toBe(101);
    expect(res.headers.get("sec-websocket-protocol")).toBe("kiko.v4");
    res.webSocket?.accept();
    res.webSocket?.close(1000, "done");
  });

  it("refuses a wrong key with a typed 401", async () => {
    const res = await upgrade(kikoWsProtocols("not-the-key").join(", "));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ ok: false, error: "unauthorized", reason: "invalid_access_key" });
  });

  it("answers an older kiko subprotocol with 426", async () => {
    const res = await upgrade(`kiko.v3, ${kikoWsProtocols(KEY)[1]}`);
    expect(res.status).toBe(426);
    expect(await res.json()).toEqual({ ok: false, error: "protocol_mismatch", protocol: 4 });
  });

  it("takes the subprotocol key only on an upgrade; a plain request needs the bearer header", async () => {
    const protocols = kikoWsProtocols(KEY).join(", ");
    const plain = await call("/api/v1/status", { headers: { "sec-websocket-protocol": protocols } });
    expect(plain.status).toBe(401);
    expect(await plain.json()).toEqual({ ok: false, error: "unauthorized", reason: "invalid_access_key" });
    expect((await call("/api/v1/status", { headers: { authorization: `Bearer ${KEY}` } })).status).toBe(200);
  });

  it("no longer serves the ws-ticket or cookie-login endpoints", async () => {
    expect((await call("/api/v1/auth", { method: "POST", body: JSON.stringify({ key: KEY }) })).status).toBe(401);
    const res = await call("/api/v1/auth/ws-ticket", { method: "POST", headers: { authorization: `Bearer ${KEY}` } });
    expect(res.status).toBe(404);
  });
});

describe("C3 typed failures and CORS", () => {
  it("answers 401 unauthorized with CORS for a loopback dev origin", async () => {
    const res = await call("/api/v1/status", { headers: { origin: "http://localhost:5202" } });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ ok: false, error: "unauthorized", reason: "invalid_access_key" });
    expect(res.headers.get("access-control-allow-origin")).toBe("http://localhost:5202");
    expect(res.headers.get("access-control-expose-headers")).toContain("server-timing");
  });

  it("answers 426 to a request declaring another protocol", async () => {
    const res = await call("/api/v1/status", { headers: { "x-kiko-protocol": "3", authorization: `Bearer ${KEY}` } });
    expect(res.status).toBe(426);
    expect(await res.json()).toEqual({ ok: false, error: "protocol_mismatch", protocol: 4 });
  });

  it("answers preflights from allowed origins with max-age 7200 and refuses others", async () => {
    const preflight = (origin: string) =>
      call("/api/v1/status", {
        method: "OPTIONS",
        headers: { origin, "access-control-request-method": "GET", "access-control-request-headers": "authorization" },
      });
    for (const origin of ["https://app.kiko.works", "http://localhost:5174", "http://127.0.0.1:8851", "http://[::1]:5202"]) {
      const ok = await preflight(origin);
      expect(ok.status).toBe(204);
      expect(ok.headers.get("access-control-allow-origin")).toBe(origin);
      expect(ok.headers.get("access-control-max-age")).toBe("7200");
      expect(ok.headers.get("access-control-allow-headers")).toContain("x-kiko-protocol");
    }
    expect((await preflight("https://evil.example")).status).toBe(403);
  });

  it("turns a thrown handler into a JSON 500 that still carries CORS", async () => {
    const broken = {
      ...keyEnv,
      TOCK_DO: {
        idFromName: () => {
          throw new Error("boom");
        },
      },
    } as unknown as Env;
    const res = await call(
      "/api/v1/status",
      { headers: { authorization: `Bearer ${KEY}`, origin: "https://app.kiko.works" } },
      broken,
    );
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ ok: false, error: "internal_error" });
    expect(res.headers.get("access-control-allow-origin")).toBe("https://app.kiko.works");
  });
});

describe("C3 503 starting", () => {
  it("answers a typed 503 with Retry-After when the Durable Object does not take the upgrade within the budget", async () => {
    const stuck = {
      ...keyEnv,
      DO_START_BUDGET_MS: "50",
      TOCK_DO: { idFromName: () => ({}), get: () => ({ fetch: () => new Promise(() => undefined) }) },
    } as unknown as Env;
    const res = await call(
      "/ws",
      { headers: { upgrade: "websocket", "sec-websocket-protocol": kikoWsProtocols(KEY).join(", "), origin: "https://app.kiko.works" } },
      stuck,
    );
    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe("1");
    expect(res.headers.get("access-control-allow-origin")).toBe("https://app.kiko.works");
    expect(await res.json()).toEqual({ ok: false, error: "starting" });
  });
});

describe("C6 Server-Timing", () => {
  it("reports auth, handler and total on an authenticated request", async () => {
    const res = await call("/api/v1/status", { headers: { authorization: `Bearer ${KEY}` } });
    expect(res.status).toBe(200);
    expect(timingMetrics(res)).toEqual(expect.arrayContaining(["auth", "handler", "total"]));
  });
});
