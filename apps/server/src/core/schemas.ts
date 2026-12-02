import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { Requests, type RequestTag } from "@tock/protocol";

type Payload<K extends RequestTag> = Schema.Struct<(typeof Requests)[K]>["Type"];

/**
 * One request as the durable object handles it: the tag, and its payload as `Requests` declares it. The transport
 * decodes the payload with the same table (the RPC group is built from it), so this type is internal now.
 */
export type ClientFrame = { [K in RequestTag]: { readonly type: K } & Payload<K> }[RequestTag];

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
