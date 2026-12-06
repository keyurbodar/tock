import * as Cache from "effect/Cache";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

export class AsyncOpError extends Schema.TaggedError<AsyncOpError, { readonly brand: unique symbol }>()(
  "AsyncOpError",
  {
    cause: Schema.Unknown,
  },
) {}

export class FileTooLargeError extends Schema.TaggedError<FileTooLargeError, { readonly brand: unique symbol }>()(
  "FileTooLargeError",
  {
    limit: Schema.Number,
    actual: Schema.Number,
  },
) {
  override get message(): string {
    return `file_too_large_without_r2_max_${this.limit}`;
  }
}

export class InvalidBackupError extends Schema.TaggedError<InvalidBackupError, { readonly brand: unique symbol }>()(
  "InvalidBackupError",
  {
    reason: Schema.String,
  },
) {
  override get message(): string {
    return `invalid_backup: ${this.reason}`;
  }
}

export class McpCallError extends Schema.TaggedError<McpCallError, { readonly brand: unique symbol }>()(
  "McpCallError",
  {
    serverName: Schema.String,
    kind: Schema.Literals(["auth", "rate_limited", "unreachable", "tool"]),
    detail: Schema.String,
  },
) {
  override get message(): string {
    return this.detail;
  }
}

export class SubrequestBudgetError extends Schema.TaggedError<
  SubrequestBudgetError,
  { readonly brand: unique symbol }
>()("SubrequestBudgetError", {
  limit: Schema.Number,
}) {
  override get message(): string {
    return `subrequest_budget_exceeded_${this.limit}`;
  }
}

function wrapPromise<A>(fn: (signal: AbortSignal) => Promise<A>): Effect.Effect<A, AsyncOpError> {
  return Effect.tryPromise({
    try: fn,
    catch: (cause) => new AsyncOpError({ cause }),
  });
}

function unwrapAsyncOp<A>(effect: Effect.Effect<A, AsyncOpError>): Promise<A> {
  return Effect.runPromise(Effect.result(effect)).then((res) => {
    if (Result.isSuccess(res)) return res.success;
    throw res.failure.cause;
  });
}

/** Runs an async mapper across items with Effect v4 structured bounded concurrency. */
export function runBounded<A, B>(
  items: readonly A[],
  concurrency: number | "unbounded",
  fn: (item: A, index: number) => Promise<B>,
): Promise<B[]> {
  if (items.length === 0) return Promise.resolve([]);
  return unwrapAsyncOp(
    Effect.forEach(items, (item, index) => wrapPromise(() => fn(item, index)), { concurrency }),
  );
}

export type SettledItem<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: unknown };

/** Runs an async mapper with bounded concurrency, capturing per-item failures without aborting siblings. */
export function runSettledBounded<A, B>(
  items: readonly A[],
  concurrency: number | "unbounded",
  fn: (item: A, index: number) => Promise<B>,
): Promise<SettledItem<B>[]> {
  if (items.length === 0) return Promise.resolve([]);
  return Effect.runPromise(
    Effect.forEach(
      items,
      (item, index) =>
        Effect.result(wrapPromise(() => fn(item, index))).pipe(
          Effect.map(
            (res): SettledItem<B> =>
              Result.isSuccess(res)
                ? { ok: true, value: res.success }
                : { ok: false, error: res.failure.cause },
          ),
        ),
      { concurrency },
    ),
  );
}

/**
 * Races multiple abort-aware async tasks using Effect.raceAll.
 * The first task that resolves to a non-null/non-undefined value wins; all losers receive AbortSignal immediately.
 */
export function raceFirstFound<T>(
  tasks: readonly ((signal: AbortSignal) => Promise<T | null | undefined>)[],
): Promise<T | null> {
  if (tasks.length === 0) return Promise.resolve(null);
  const effects = tasks.map((task) =>
    wrapPromise(async (signal) => {
      const val = await task(signal);
      if (val === null || val === undefined) {
        throw new Error("not_found");
      }
      return val;
    }),
  );
  return Effect.runPromise(Effect.raceAll(effects).pipe(Effect.orElseSucceed(() => null as T | null)));
}

/** Runs an abort-aware async operation with an Effect v4 timeout, returning null on timeout. */
export function withTimeoutOption<T>(
  duration: Duration.Input,
  fn: (signal: AbortSignal) => Promise<T>,
): Promise<T | null> {
  return unwrapAsyncOp(
    wrapPromise(fn).pipe(
      Effect.timeoutOption(duration),
      Effect.map((opt) => (Option.isSome(opt) ? opt.value : null)),
    ),
  );
}

/** Retries transient async failures with jittered exponential backoff via Effect v4 Schedule. */
export function retryWithBackoff<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  opts: {
    readonly times: number;
    readonly baseDelay: Duration.Input;
    readonly shouldRetry?: (cause: unknown) => boolean;
  },
): Promise<T> {
  const base = Schedule.exponential(opts.baseDelay).pipe(Schedule.jittered);
  return unwrapAsyncOp(
    wrapPromise(fn).pipe(
      Effect.retry({
        schedule: base,
        times: opts.times,
        ...(opts.shouldRetry ? { while: (err) => opts.shouldRetry!(err.cause) } : {}),
      }),
    ),
  );
}

export interface SingleFlightCache<K, V> {
  get(key: K): Promise<V>;
  invalidate(key: K): Promise<void>;
  invalidateAll(): Promise<void>;
}

/**
 * Single-flight LRU + TTL async cache built directly on Effect v4 `Cache.make`.
 * Concurrent calls for the same missing key share one in-flight lookup (no thundering herd).
 */
export function createSingleFlightCache<K, V>(opts: {
  readonly capacity: number;
  readonly ttl?: Duration.Input;
  readonly lookup: (key: K) => Promise<V>;
}): SingleFlightCache<K, V> {
  const successTtl = opts.ttl !== undefined ? opts.ttl : Duration.infinity;
  let cachePromise: Promise<Cache.Cache<K, V, AsyncOpError>> | null = null;
  const getCache = (): Promise<Cache.Cache<K, V, AsyncOpError>> => {
    if (!cachePromise) {
      cachePromise = Effect.runPromise(
        Cache.makeWith((key: K) => wrapPromise(() => opts.lookup(key)), {
          capacity: opts.capacity,
          timeToLive: (exit) => (Exit.isSuccess(exit) ? successTtl : Duration.zero),
        }),
      );
    }
    return cachePromise;
  };
  return {
    async get(key: K): Promise<V> {
      const cache = await getCache();
      return unwrapAsyncOp(Cache.get(cache, key));
    },
    async invalidate(key: K): Promise<void> {
      if (!cachePromise) return;
      const cache = await getCache();
      await Effect.runPromise(Cache.invalidate(cache, key));
    },
    async invalidateAll(): Promise<void> {
      if (!cachePromise) return;
      const cache = await getCache();
      await Effect.runPromise(Cache.invalidateAll(cache));
    },
  };
}
