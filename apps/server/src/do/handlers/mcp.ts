import * as Effect from "effect/Effect";
import { Catalog } from "../../mcp/Catalog.js";
import { Mcp } from "../../mcp/Mcp.js";
import { mcpServerView } from "../../mcp/policy.js";
import { DomainEvents } from "../../platform/DomainEvents.js";
import { toRpcFailure } from "./failure.js";
import type { Payload } from "./types.js";

export const mcpHandlers = {
  "mcp.list": Effect.fn("Rpc.mcp.list")(function* (_payload: Payload<"mcp.list">) {
    const mcp = yield* Mcp;
    return yield* mcp.listServerViews();
  }),
  "mcp.test": Effect.fn("Rpc.mcp.test")(function* (payload: Payload<"mcp.test">) {
    const mcp = yield* Mcp;
    const events = yield* DomainEvents;
    const view = mcpServerView(
      yield* mcp.checkServer(payload.idOrName).pipe(Effect.mapError(toRpcFailure)),
    );
    yield* events.announce("domain.changed", { domain: "mcp", action: "refresh", id: view.name });
    return view;
  }),
  "mcp.enable": Effect.fn("Rpc.mcp.enable")(function* (payload: Payload<"mcp.enable">) {
    const mcp = yield* Mcp;
    const events = yield* DomainEvents;
    const view = mcpServerView(
      yield* mcp.setEnabled(payload.idOrName, payload.enabled).pipe(Effect.mapError(toRpcFailure)),
    );
    yield* events.announce("domain.changed", { domain: "mcp", action: "upsert", id: view.name });
    return view;
  }),
  "mcp.delete": Effect.fn("Rpc.mcp.delete")(function* (payload: Payload<"mcp.delete">) {
    const mcp = yield* Mcp;
    const events = yield* DomainEvents;
    const deleted = yield* mcp.deleteServer(payload.idOrName).pipe(Effect.mapError(toRpcFailure));
    if (deleted)
      yield* events.announce("domain.changed", {
        domain: "mcp",
        action: "delete",
        id: payload.idOrName,
      });
    return { deleted };
  }),
  "mcp.upsert": Effect.fn("Rpc.mcp.upsert")(function* (payload: Payload<"mcp.upsert">) {
    const mcp = yield* Mcp;
    const events = yield* DomainEvents;
    const view = mcpServerView(
      yield* mcp
        .upsertServer(payload.name, payload.url, payload.headers, payload.authMode, {
          allowTools: payload.allowTools,
          denyTools: payload.denyTools,
        })
        .pipe(Effect.mapError(toRpcFailure)),
    );
    yield* events.announce("domain.changed", { domain: "mcp", action: "upsert", id: view.name });
    return view;
  }),
  "mcp.connectOAuth": Effect.fn("Rpc.mcp.connectOAuth")(function* (
    payload: Payload<"mcp.connectOAuth">,
  ) {
    const mcp = yield* Mcp;
    const events = yield* DomainEvents;
    const res = yield* mcp
      .connectOAuth(payload.name, payload.url, payload.callbackHost)
      .pipe(Effect.mapError(toRpcFailure));
    yield* events.announce("domain.changed", { domain: "mcp", action: "upsert", id: payload.name });
    return res;
  }),
  "mcp.freshSignIn": Effect.fn("Rpc.mcp.freshSignIn")(function* (
    payload: Payload<"mcp.freshSignIn">,
  ) {
    const mcp = yield* Mcp;
    const events = yield* DomainEvents;
    const res = yield* mcp
      .freshSignIn(payload.idOrName, payload.callbackHost)
      .pipe(Effect.mapError(toRpcFailure));
    yield* events.announce("domain.changed", {
      domain: "mcp",
      action: "refresh",
      id: payload.idOrName,
    });
    return res;
  }),
  "mcp.reconnect": Effect.fn("Rpc.mcp.reconnect")(function* (payload: Payload<"mcp.reconnect">) {
    const mcp = yield* Mcp;
    const events = yield* DomainEvents;
    const res = yield* mcp
      .reconnect(payload.idOrName, payload.callbackHost)
      .pipe(Effect.mapError(toRpcFailure));
    yield* events.announce("domain.changed", {
      domain: "mcp",
      action: "refresh",
      id: payload.idOrName,
    });
    return res;
  }),
  "mcp.tools": Effect.fn("Rpc.mcp.tools")(function* (payload: Payload<"mcp.tools">) {
    const mcp = yield* Mcp;
    return {
      tools: yield* mcp
        .discoverTools(payload.serverName, payload.force ?? false)
        .pipe(Effect.mapError(toRpcFailure)),
    };
  }),
  "mcp.composioToolkit": Effect.fn("Rpc.mcp.composioToolkit")(function* (
    payload: Payload<"mcp.composioToolkit">,
  ) {
    const mcp = yield* Mcp;
    const events = yield* DomainEvents;
    const res = yield* mcp
      .manageComposioToolkit(payload.slug, payload.action ?? "connect")
      .pipe(Effect.mapError(toRpcFailure));
    yield* events.announce("domain.changed", { domain: "catalog", action: "refresh" });
    return res;
  }),
  "mcp.registrySearch": Effect.fn("Rpc.mcp.registrySearch")(function* (
    payload: Payload<"mcp.registrySearch">,
  ) {
    const catalog = yield* Catalog;
    return yield* catalog
      .searchRegistry(payload.query, payload.cursor)
      .pipe(Effect.mapError(toRpcFailure));
  }),
};
