import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** A promise the Worker awaited rejected; the Worker answers it as a CORS 500. */
export class WorkerHandlerError extends Schema.TaggedError<WorkerHandlerError, { readonly brand: unique symbol }>()(
  "WorkerHandlerError",
  { cause: Schema.Unknown },
) {}

/** A call across the Worker's promise boundary: a Durable Object stub, R2, or the platform's Request and Cache APIs. */
export const call = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: (cause) => new WorkerHandlerError({ cause }) });
