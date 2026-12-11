import * as Effect from "effect/Effect";
import { Catalog } from "../../mcp/Catalog.js";
import { Plugins } from "../../mcp/Plugins.js";
import { DomainEvents } from "../../platform/DomainEvents.js";
import { toRpcFailure } from "./failure.js";
import type { Payload } from "./types.js";

export const catalogHandlers = {
  "catalog.sources.list": Effect.fn("Rpc.catalog.sources.list")(function* (
    _payload: Payload<"catalog.sources.list">,
  ) {
    const catalog = yield* Catalog;
    return yield* catalog.listSources();
  }),
  "catalog.sources.add": Effect.fn("Rpc.catalog.sources.add")(function* (
    payload: Payload<"catalog.sources.add">,
  ) {
    const catalog = yield* Catalog;
    return yield* catalog
      .addSource({ kind: payload.kind, label: payload.label, url: payload.url })
      .pipe(Effect.mapError(toRpcFailure));
  }),
  "catalog.sources.toggle": Effect.fn("Rpc.catalog.sources.toggle")(function* (
    payload: Payload<"catalog.sources.toggle">,
  ) {
    const catalog = yield* Catalog;
    return yield* catalog
      .toggleSource(payload.id, { enabled: payload.enabled, autoSync: payload.autoSync })
      .pipe(Effect.mapError(toRpcFailure));
  }),
  "catalog.sources.remove": Effect.fn("Rpc.catalog.sources.remove")(function* (
    payload: Payload<"catalog.sources.remove">,
  ) {
    const catalog = yield* Catalog;
    const plugins = yield* Plugins;
    const events = yield* DomainEvents;
    const deleted = yield* catalog.removeSource(payload.id);
    if (deleted && payload.uninstallPlugins !== false) {
      const removed = yield* plugins.uninstallBySource(payload.id);
      if (removed > 0) {
        yield* events.announce("domain.changed", {
          domain: "plugins",
          action: "delete",
          id: payload.id,
        });
        yield* events.announce("domain.changed", { domain: "skills", action: "refresh" });
      }
    }
    return { deleted };
  }),
  "catalog.explore": Effect.fn("Rpc.catalog.explore")(function* (
    payload: Payload<"catalog.explore">,
  ) {
    const catalog = yield* Catalog;
    return yield* catalog
      .explore({
        query: payload.query,
        kind: payload.kind,
        category: payload.category,
        forceRefresh: payload.forceRefresh,
      })
      .pipe(Effect.mapError(toRpcFailure));
  }),
  "catalog.refresh": Effect.fn("Rpc.catalog.refresh")(function* (
    payload: Payload<"catalog.refresh">,
  ) {
    const catalog = yield* Catalog;
    return yield* catalog.refresh(payload.sourceId).pipe(Effect.mapError(toRpcFailure));
  }),
  "catalog.tools": Effect.fn("Rpc.catalog.tools")(function* (payload: Payload<"catalog.tools">) {
    const catalog = yield* Catalog;
    return {
      tools: yield* catalog.fetchItemTools(payload.itemId).pipe(Effect.mapError(toRpcFailure)),
    };
  }),
  "catalog.inspectPlugin": Effect.fn("Rpc.catalog.inspectPlugin")(function* (
    payload: Payload<"catalog.inspectPlugin">,
  ) {
    const plugins = yield* Plugins;
    return yield* plugins
      .inspectRemote({ slug: payload.slug, repoUrl: payload.repoUrl })
      .pipe(Effect.mapError(toRpcFailure));
  }),
  "catalog.readRepoFile": Effect.fn("Rpc.catalog.readRepoFile")(function* (
    payload: Payload<"catalog.readRepoFile">,
  ) {
    const plugins = yield* Plugins;
    return yield* plugins
      .readRemoteFile(payload.repoUrl, payload.path)
      .pipe(Effect.mapError(toRpcFailure));
  }),
};

export const pluginHandlers = {
  "plugin.list": Effect.fn("Rpc.plugin.list")(function* (_payload: Payload<"plugin.list">) {
    const plugins = yield* Plugins;
    return yield* plugins.list();
  }),
  "plugin.install": Effect.fn("Rpc.plugin.install")(function* (payload: Payload<"plugin.install">) {
    const plugins = yield* Plugins;
    return yield* plugins
      .install({ slug: payload.slug, repoUrl: payload.repoUrl, sourceId: payload.sourceId })
      .pipe(Effect.mapError(toRpcFailure));
  }),
  "plugin.toggle": Effect.fn("Rpc.plugin.toggle")(function* (payload: Payload<"plugin.toggle">) {
    const plugins = yield* Plugins;
    return yield* plugins.toggle(payload.slug, payload.enabled).pipe(Effect.mapError(toRpcFailure));
  }),
  "plugin.uninstall": Effect.fn("Rpc.plugin.uninstall")(function* (
    payload: Payload<"plugin.uninstall">,
  ) {
    const plugins = yield* Plugins;
    return { deleted: yield* plugins.uninstall(payload.slug).pipe(Effect.mapError(toRpcFailure)) };
  }),
  "plugin.refresh": Effect.fn("Rpc.plugin.refresh")(function* (payload: Payload<"plugin.refresh">) {
    const plugins = yield* Plugins;
    return yield* plugins.refresh(payload.slug).pipe(Effect.mapError(toRpcFailure));
  }),
  "plugin.readFile": Effect.fn("Rpc.plugin.readFile")(function* (
    payload: Payload<"plugin.readFile">,
  ) {
    const plugins = yield* Plugins;
    return yield* plugins.readFile(payload.slug, payload.path).pipe(Effect.mapError(toRpcFailure));
  }),
  "plugin.upload": Effect.fn("Rpc.plugin.upload")(function* (payload: Payload<"plugin.upload">) {
    const plugins = yield* Plugins;
    return yield* plugins
      .uploadArchive(payload.filename, payload.contentBase64)
      .pipe(Effect.mapError(toRpcFailure));
  }),
};
