import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const UnknownJson = Schema.fromJsonString(Schema.Unknown);

/** Encodes server-built data for a JSON column. The data is plain, so a failure is a defect. */
export const encodeJson = (value: unknown): Effect.Effect<string> =>
  Schema.encodeEffect(UnknownJson)(value).pipe(Effect.orDie);

/**
 * Decodes a JSON column against its schema. A corrupt or foreign value decodes to the fallback,
 * so one bad row never breaks a read (performance-audit E5: drop it and continue).
 */
export const decodeJsonOr = <S extends Schema.Constraint & { readonly DecodingServices: never }>(
  schema: S,
  fallback: S["Type"],
): ((raw: unknown) => S["Type"]) => {
  const decode = Schema.decodeUnknownOption(Schema.fromJsonString(schema));
  return (raw) =>
    typeof raw === "string" ? Option.getOrElse(decode(raw), () => fallback) : fallback;
};
