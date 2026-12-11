import type { DomainChangedPayload, SyncDomain } from "@kiko/protocol";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

export interface DomainChange {
  readonly action: DomainChangedPayload["action"];
  readonly id?: string;
  /** A thread (channel) id, already resolved from any session id by the emitting service. */
  readonly channelId?: string | null;
}

/** Live events to every connected client. The Durable Object's stream hub is the sink. */
export class DomainEvents extends Context.Service<
  DomainEvents,
  {
    readonly announce: (event: string, payload: unknown) => Effect.Effect<void>;
    /** Emits `domain.changed` so clients refetch the domain. Costs no SQLite write. */
    readonly changed: (domain: SyncDomain, change: DomainChange) => Effect.Effect<void>;
  }
>()("@kiko/server/platform/DomainEvents") {}

export const layer = (announce: (event: string, payload: unknown) => void) =>
  Layer.succeed(
    DomainEvents,
    DomainEvents.of({
      announce: Effect.fn("DomainEvents.announce")((event: string, payload: unknown) =>
        Effect.sync(() => announce(event, payload)),
      ),
      changed: Effect.fn("DomainEvents.changed")((domain: SyncDomain, change: DomainChange) =>
        Effect.sync(() => {
          const payload: DomainChangedPayload = {
            domain,
            action: change.action,
            ...(change.id !== undefined ? { id: change.id } : {}),
            ...(change.channelId !== undefined ? { channelId: change.channelId } : {}),
          };
          announce("domain.changed", payload);
        }),
      ),
    }),
  );
