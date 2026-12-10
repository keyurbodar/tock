import type { Env } from "../env.js";

const DEFAULT_ALLOWED_ORIGINS = ["https://app.kiko.works"];

function parseAllowedOrigins(env: Env): readonly string[] {
  const configured = (env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return configured.length > 0 ? configured : DEFAULT_ALLOWED_ORIGINS;
}

export function resolveAllowedOrigin(request: Request, env: Env): string | null {
  const origin = request.headers.get("origin")?.trim();
  if (!origin) return null;

  const allowed = parseAllowedOrigins(env);
  if (allowed.includes("*") || allowed.includes(origin)) return origin;

  // Always permit loopback origins during local development.
  if (
    env.DEV_ALLOW_ANON === "1" ||
    /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)
  ) {
    if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) {
      return origin;
    }
  }
  return null;
}

export function handleCorsPreflight(request: Request, env: Env): Response | null {
  if (request.method !== "OPTIONS") return null;
  // Only intercept genuine CORS preflights; let other OPTIONS requests fall through.
  if (!request.headers.get("origin")?.trim() || !request.headers.get("access-control-request-method")?.trim()) {
    return null;
  }
  const allowedOrigin = resolveAllowedOrigin(request, env);
  if (!allowedOrigin) return new Response(null, { status: 403 });
  return new Response(null, {
    status: 204,
    headers: {
      "access-control-allow-origin": allowedOrigin,
      "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
      "access-control-allow-headers":
        "authorization, content-type, x-kiko-owner, x-kiko-hook-token",
      "access-control-allow-credentials": "true",
      "access-control-max-age": "86400",
      vary: "Origin",
    },
  });
}

export function withCors(request: Request, env: Env, response: Response): Response {
  // Never wrap WebSocket 101 Switching Protocols responses.
  if (response.status === 101) return response;
  const allowedOrigin = resolveAllowedOrigin(request, env);
  if (!allowedOrigin) return response;

  const headers = new Headers(response.headers);
  headers.set("access-control-allow-origin", allowedOrigin);
  headers.set("access-control-allow-credentials", "true");
  headers.append("vary", "Origin");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
