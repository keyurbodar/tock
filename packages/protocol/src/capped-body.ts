import * as Bytes from "effect/Bytes";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

/** The stream's bytes, or null once they pass `maxBytes` (reading stops there). */
export const readCappedStream = <E>(stream: Stream.Stream<Uint8Array, E>, maxBytes: number) =>
  Effect.suspend(() => {
    const chunks: Uint8Array[] = [];
    let total = 0;
    return stream.pipe(
      Stream.runForEachWhile((chunk) =>
        Effect.sync(() => {
          total += chunk.byteLength;
          chunks.push(chunk);
          return total <= maxBytes;
        }),
      ),
      Effect.map(() => (total > maxBytes ? null : Bytes.concat(chunks))),
    );
  });

class BodyReadFailed extends Schema.TaggedError<BodyReadFailed, { readonly brand: unique symbol }>()("BodyReadFailed", {
  cause: Schema.Defect(),
}) {}

/** A request or response body's bytes, or null once they pass `maxBytes` (reading stops there). */
export const readCapped = (body: ReadableStream<Uint8Array> | null, maxBytes: number) =>
  body === null
    ? Effect.succeed<Uint8Array<ArrayBuffer> | null>(new Uint8Array(0))
    : readCappedStream(Stream.fromReadableStream({ evaluate: () => body, onError: (cause) => new BodyReadFailed({ cause }) }), maxBytes);
