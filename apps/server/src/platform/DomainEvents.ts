import type { DomainChangedPayload, SyncDomain } from "@kiko/protocol";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { DoStorage } from "./DoStorage.js";

export interface DomainChange {
  readonly action: DomainChangedPayload["action"];
  readonly id?: string;
  /** A thread id, or a pi session id that is resolved to its thread before it is sent. */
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
  Layer.effect(
    DomainEvents,
    Effect.gen(function* () {
      const { sql } = yield* DoStorage;
      const threadOf = (raw: string): string =>
        sql
          .exec<{ id: string }>(
            "SELECT id FROM tock_threads WHERE session = ? AND deleted = 0",
            raw,
          )
          .toArray()[0]?.id ?? raw;
      return DomainEvents.of({
        announce: Effect.fn("DomainEvents.announce")((event: string, payload: unknown) =>
          Effect.sync(() => announce(event, payload)),
        ),
        changed: Effect.fn("DomainEvents.changed")((domain: SyncDomain, change: DomainChange) =>
          Effect.sync(() => {
            const payload: DomainChangedPayload = {
              domain,
              action: change.action,
              ...(change.id !== undefined ? { id: change.id } : {}),
              ...(change.channelId !== undefined
                ? { channelId: change.channelId ? threadOf(change.channelId) : null }
                : {}),
            };
            announce("domain.changed", payload);
          }),
        ),
      });
    }),
  );
