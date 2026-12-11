import type { SurfaceDataPatch } from "@kiko/protocol/surface";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { decodeJsonOr } from "../platform/Json.js";

export const WATCH_URL_MAX_BYTES = 16_000;

const decodeAnyJson = decodeJsonOr(Schema.Unknown, undefined);

function toPatches(items: unknown): SurfaceDataPatch[] | null {
  if (!Array.isArray(items) || items.length === 0) return null;
  const out: SurfaceDataPatch[] = [];
  for (const item of items) {
    if (Predicate.isObject(item) && typeof item.path === "string" && "value" in item) {
      out.push({ path: item.path, value: item.value });
    }
  }
  return out.length > 0 ? out : null;
}

/**
 * Surface data patches in a check's JSON output: a bare array of {path, value}, or {patches | dataPatches, wake}.
 * `wake` asks for the model to run after the patch.
 */
export function extractSurfacePatches(
  rawJson: string,
): { readonly patches: SurfaceDataPatch[]; readonly wake: boolean } | null {
  if (!rawJson.trim()) return null;
  const parsed = decodeAnyJson(rawJson);
  if (Array.isArray(parsed)) {
    const patches = toPatches(parsed);
    return patches ? { patches, wake: false } : null;
  }
  if (Predicate.isObject(parsed)) {
    const patches = toPatches(parsed.patches ?? parsed.dataPatches);
    if (patches) return { patches, wake: parsed.wake === true };
  }
  return null;
}

const McpWatchJson = Schema.Struct({
  server: Schema.optional(Schema.Unknown),
  tool: Schema.optional(Schema.Unknown),
  args: Schema.optional(Schema.Unknown),
});
const decodeMcpWatch = decodeJsonOr(McpWatchJson, {});

/** An MCP watch target, either `server:tool` or JSON `{server, tool, args}`; null when either name is missing. */
export function parseMcpWatchTarget(
  target: string,
): { readonly server: string; readonly tool: string; readonly args: Record<string, unknown> } | null {
  let server = "";
  let tool = "";
  let args: Record<string, unknown> = {};
  if (target.trim().startsWith("{")) {
    const parsed = decodeMcpWatch(target);
    server = typeof parsed.server === "string" ? parsed.server : "";
    tool = typeof parsed.tool === "string" ? parsed.tool : "";
    args = Predicate.isObject(parsed.args) ? (parsed.args as Record<string, unknown>) : {};
  } else {
    const [s, t] = target.split(":", 2);
    server = s ?? "";
    tool = t ?? "";
  }
  return server && tool ? { server, tool, args } : null;
}
