import type { DomainChangedPayload, SyncDomain } from "@kiko/protocol";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import { DoStorage } from "./DoStorage.js";

export interface DomainChange {
  readonly action: DomainChangedPayload["action"];
  readonly id?: string;
  /** A thread id, or a pi session id that is resolved to its thread before it is sent. */
  readonly channelId?: string | null;
}

/** Where announced events go: the Durable Object's stream hub, listening for as long as its scope lives. */
export type DomainEventSink = (event: string, payload: unknown) => Effect.Effect<void>;

/** Live events to every connected client. An event announced while nothing listens reaches no one. */
export class DomainEvents extends Context.Service<
  DomainEvents,
  {
    readonly announce: (event: string, payload: unknown) => Effect.Effect<void>;
    /** Emits `domain.changed` so clients refetch the domain. Costs no SQLite write. */
    readonly changed: (domain: SyncDomain, change: DomainChange) => Effect.Effect<void>;
    readonly listen: (sink: DomainEventSink) => Effect.Effect<void, never, Scope.Scope>;
  }
>()("@kiko/server/platform/DomainEvents") {}

export const layer = Layer.effect(
  DomainEvents,
  Effect.gen(function* () {
    const { sql } = yield* DoStorage;
    const sinks = new Set<DomainEventSink>();
    const threadOf = (raw: string): string =>
      sql.exec<{ id: string }>("SELECT id FROM tock_threads WHERE session = ? AND deleted = 0", raw).toArray()[0]?.id ?? raw;
    const announce = Effect.fn("DomainEvents.announce")((event: string, payload: unknown) =>
      Effect.forEach([...sinks], (sink) => sink(event, payload), { discard: true }),
    );
    return DomainEvents.of({
      announce,
      changed: Effect.fn("DomainEvents.changed")((domain: SyncDomain, change: DomainChange) =>
        Effect.suspend(() => {
          const payload: DomainChangedPayload = {
            domain,
            action: change.action,
            ...(change.id !== undefined ? { id: change.id } : {}),
            ...(change.channelId !== undefined ? { channelId: change.channelId ? threadOf(change.channelId) : null } : {}),
          };
          return announce("domain.changed", payload);
        }),
      ),
      listen: Effect.fn("DomainEvents.listen")((sink: DomainEventSink) =>
        Effect.acquireRelease(
          Effect.sync(() => void sinks.add(sink)),
          () => Effect.sync(() => void sinks.delete(sink)),
        ),
      ),
    });
  }),
);
