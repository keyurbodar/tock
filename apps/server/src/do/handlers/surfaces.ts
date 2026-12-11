import * as Effect from "effect/Effect";
import { DoEnv } from "../../platform/DoEnv.js";
import { DoSessions } from "../../platform/DoSessions.js";
import { DomainEvents } from "../../platform/DomainEvents.js";
import { Surfaces } from "../../storage/Surfaces.js";
import { Visuals } from "../../storage/Visuals.js";
import type { Payload } from "./types.js";

export const surfaceHandlers = {
  "surface.list": Effect.fn("Rpc.surface.list")(function* (payload: Payload<"surface.list">) {
    const surfaces = yield* Surfaces;
    return { surfaces: yield* surfaces.list({ channelId: payload.channelId, status: payload.status }) };
  }),
  "surface.get": Effect.fn("Rpc.surface.get")(function* (payload: Payload<"surface.get">) {
    const surfaces = yield* Surfaces;
    return { surface: (yield* surfaces.get(payload.surfaceId)) ?? null };
  }),
  "surface.close": Effect.fn("Rpc.surface.close")(function* (payload: Payload<"surface.close">) {
    const surfaces = yield* Surfaces;
    const events = yield* DomainEvents;
    const closed = yield* surfaces.close(payload.surfaceId);
    if (closed) yield* events.announce("surface.updated", closed);
    return { surface: closed };
  }),
  "surface.delete": Effect.fn("Rpc.surface.delete")(function* (payload: Payload<"surface.delete">) {
    const surfaces = yield* Surfaces;
    return { deleted: yield* surfaces.delete(payload.surfaceId) };
  }),
  "visual.share": Effect.fn("Rpc.visual.share")(function* (payload: Payload<"visual.share">) {
    const visuals = yield* Visuals;
    const owner = yield* (yield* DoSessions).owner;
    const env = yield* DoEnv;
    return yield* visuals.createShareToken(payload.visualId, owner, env.VAULT_MASTER_KEY ?? "", payload.ttlSeconds);
  }),
  "visual.unshare": Effect.fn("Rpc.visual.unshare")(function* (payload: Payload<"visual.unshare">) {
    const visuals = yield* Visuals;
    return { revoked: (yield* visuals.setShareToken(payload.visualId, null)) !== null };
  }),
};
