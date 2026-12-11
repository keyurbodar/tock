import * as Effect from "effect/Effect";
import * as Tracer from "effect/Tracer";

/** One Server-Timing metric: the span that produced it and its duration. */
export interface TimingEntry {
  readonly metric: string;
  readonly ms: number;
}

/**
 * Runs `effect` with a tracer that records every span named in `metrics` (span name → Server-Timing metric),
 * and returns the result together with the recorded entries in the order the spans ended.
 */
export const collectServerTiming = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
  metrics: Readonly<Record<string, string>>,
): Effect.Effect<readonly [A, ReadonlyArray<TimingEntry>], E, R> =>
  Effect.suspend(() => {
    const entries: TimingEntry[] = [];
    const tracer = Tracer.make({
      span(options) {
        const span = new Tracer.NativeSpan(options);
        const metric = metrics[options.name];
        if (metric === undefined) return span;
        const end = span.end.bind(span);
        span.end = (endTime, exit) => {
          end(endTime, exit);
          entries.push({ metric, ms: Number(endTime - options.startTime) / 1e6 });
        };
        return span;
      },
    });
    return Effect.withTracer(effect, tracer).pipe(Effect.map((a) => [a, entries] as const));
  });

/** `auth;dur=1.2, handler;dur=30.5`: durations rounded to 0.1 ms. */
export const formatServerTiming = (entries: ReadonlyArray<TimingEntry>): string =>
  entries.map((entry) => `${entry.metric};dur=${Math.round(entry.ms * 10) / 10}`).join(", ");
