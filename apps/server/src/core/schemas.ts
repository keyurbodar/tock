import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { Requests, type RequestTag } from "@tock/protocol";

type Payload<K extends RequestTag> = Schema.Struct<(typeof Requests)[K]>["Type"];

/** A socket frame: the request's id and tag, and its payload as `Requests` declares it. */
export type ClientFrame = { [K in RequestTag]: { readonly id: string; readonly type: K } & Payload<K> }[RequestTag] | { readonly id: string; readonly type: "ping" };

const decoders = new Map<string, (input: unknown) => Result.Result<Record<string, unknown>, Schema.SchemaError>>(
  Object.entries(Requests).map(([type, fields]) => [type, Schema.decodeUnknownResult(Schema.Struct(fields)) as (input: unknown) => Result.Result<Record<string, unknown>, Schema.SchemaError>]),
);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Decodes one socket frame at the boundary: the tag picks the payload schema, so a bad field names itself. */
export function parseClientFrame(raw: unknown): { ok: true; frame: ClientFrame } | { ok: false; error: string } {
  if (!isRecord(raw) || typeof raw.id !== "string" || raw.id === "" || typeof raw.type !== "string") return { ok: false, error: "$: a frame needs a string id and type" };
  const { id, type, ...payload } = raw;
  if (type === "ping") return { ok: true, frame: { id, type } };
  const decode = decoders.get(type);
  if (!decode) return { ok: false, error: `type: unknown request ${type}` };
  const result = decode(payload);
  return Result.isSuccess(result) ? { ok: true, frame: { id, type, ...result.success } as ClientFrame } : { ok: false, error: result.failure.message };
}

/** An HTTP JSON body decoded with its schema; a body that does not decode answers 400 with the issues. */
export async function parseJsonBody<S extends Schema.Codec<unknown, unknown, never, never>>(
  request: Request,
  schema: S,
): Promise<{ ok: true; value: S["Type"] } | { ok: false; response: Response }> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return { ok: false, response: Response.json({ ok: false, error: "invalid_json" }, { status: 400 }) };
  }
  const result = Schema.decodeUnknownResult(schema)(raw);
  if (Result.isSuccess(result)) return { ok: true, value: result.success };
  return { ok: false, response: Response.json({ ok: false, error: "invalid_body", details: [result.failure.message] }, { status: 400 }) };
}
