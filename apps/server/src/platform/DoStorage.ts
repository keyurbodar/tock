import * as Context from "effect/Context";

/** The Durable Object's storage: the KV/transaction API and its synchronous SQLite handle. */
export class DoStorage extends Context.Service<
  DoStorage,
  {
    readonly storage: DurableObjectStorage;
    readonly sql: SqlStorage;
  }
>()("@kiko/server/platform/DoStorage") {}
