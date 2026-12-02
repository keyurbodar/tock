import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import * as SchemaGetter from "effect/SchemaGetter"

/**
 * A list decoded item by item: an item that fails its schema is dropped (and counted by `decodeEach`), never the list.
 * One malformed row from the server, the IndexedDB cache or an old build must cost that row only (t3code decodes its
 * cached and streamed lists the same way, `Schema.decodeUnknownOption` per item). Encoding drops an item that cannot be
 * encoded, so a server never fails a whole reply on one bad row either.
 */
export const LenientArray = <S extends Schema.Codec<any, any, never, never>>(item: S) => {
  const decodeItem = Schema.decodeUnknownOption(item)
  const encodeItem = Schema.encodeUnknownOption(item)
  return Schema.Array(Schema.Unknown).pipe(
    Schema.decodeTo(Schema.Array(Schema.toType(item)), {
      decode: SchemaGetter.transform((items: ReadonlyArray<unknown>) => items.flatMap((value) => Option.toArray(decodeItem(value)))),
      encode: SchemaGetter.transform((items: ReadonlyArray<S["Type"]>) => items.flatMap((value) => Option.toArray(encodeItem(value)))),
    }),
  )
}

/** Decodes a list from an untrusted source item by item: the rows that decode, and how many were dropped. */
export const decodeEach = <S extends Schema.Codec<any, any, never, never>>(item: S) => {
  const decodeItem = Schema.decodeUnknownOption(item)
  return (input: unknown): { readonly items: ReadonlyArray<S["Type"]>; readonly dropped: number } => {
    if (!Array.isArray(input)) return { items: [], dropped: input === undefined || input === null ? 0 : 1 }
    const items = input.flatMap((value) => Option.toArray(decodeItem(value)))
    return { items, dropped: input.length - items.length }
  }
}

/** An object whose unknown keys survive decoding: transcript data is pi's, and Tock reads only the fields it names. */
export const Open = <const Fields extends Schema.Struct.Fields>(fields: Fields) =>
  Schema.StructWithRest(Schema.Struct(fields), [Schema.Record(Schema.String, Schema.Unknown)])

/** A field that falls back instead of failing its row: a missing key, or a stored value from an older build, reads as the default. */
export const Fallback = <S extends Schema.Codec<any, any, never, never>>(schema: S, fallback: S["Type"]) => {
  const decodeValue = Schema.decodeUnknownOption(schema)
  return Schema.Unknown.pipe(
    Schema.decodeTo(Schema.toType(schema), {
      decode: SchemaGetter.transform((value: unknown) => Option.getOrElse(decodeValue(value), () => fallback)),
      encode: SchemaGetter.transform((value: S["Type"]) => value as unknown),
    }),
    Schema.withDecodingDefault(Effect.undefined),
  )
}
