import { RpcFailure } from "@kiko/protocol";
import * as Effect from "effect/Effect";
import { Mcp } from "../../mcp/Mcp.js";
import { Memory } from "../../memory/Memory.js";
import { Notes } from "../../memory/Notes.js";
import { DomainEvents } from "../../platform/DomainEvents.js";
import { Vault } from "../../storage/Vault.js";
import { toRpcFailure } from "./failure.js";
import type { Payload } from "./types.js";

export const memoryHandlers = {
  "memory.topics": Effect.fn("Rpc.memory.topics")(function* (payload: Payload<"memory.topics">) {
    const memory = yield* Memory;
    return { topics: yield* memory.listTopics(payload.channelId) };
  }),
  "memory.deleteTopic": Effect.fn("Rpc.memory.deleteTopic")(function* (
    payload: Payload<"memory.deleteTopic">,
  ) {
    const memory = yield* Memory;
    return { deleted: yield* memory.deleteTopic(payload.topic, payload.channelId) };
  }),
  "memory.reset": Effect.fn("Rpc.memory.reset")(function* (payload: Payload<"memory.reset">) {
    const memory = yield* Memory;
    return yield* memory.reset(payload.channelId ?? null);
  }),
  "memory.get": Effect.fn("Rpc.memory.get")(function* (payload: Payload<"memory.get">) {
    const memory = yield* Memory;
    return {
      core: yield* memory.getCore(),
      ...(payload.channelId ? { channel: yield* memory.getChannelMemory(payload.channelId) } : {}),
      recent: yield* memory.recent(10, payload.channelId),
    };
  }),
  "memory.search": Effect.fn("Rpc.memory.search")(function* (payload: Payload<"memory.search">) {
    const memory = yield* Memory;
    return yield* memory
      .searchHybrid(payload.query, payload.limit ?? 8, payload.channelId)
      .pipe(Effect.mapError(toRpcFailure));
  }),
};

export const notesHandlers = {
  "notes.list": Effect.fn("Rpc.notes.list")(function* (_payload: Payload<"notes.list">) {
    const notes = yield* Notes;
    return yield* notes.list();
  }),
  "notes.put": Effect.fn("Rpc.notes.put")(function* (payload: Payload<"notes.put">) {
    const notes = yield* Notes;
    const events = yield* DomainEvents;
    const changed = yield* notes.put(payload.notes);
    if (changed.length) yield* events.announce("notes.sync", { put: changed });
    return { changed: changed.length };
  }),
  "notes.read": Effect.fn("Rpc.notes.read")(function* (payload: Payload<"notes.read">) {
    const notes = yield* Notes;
    const events = yield* DomainEvents;
    yield* notes.read(payload);
    yield* events.announce("notes.sync", {
      read: { chat: payload.chat ?? null, all: payload.all === true },
    });
    return { ok: true };
  }),
  "notes.drop": Effect.fn("Rpc.notes.drop")(function* (payload: Payload<"notes.drop">) {
    const notes = yield* Notes;
    const events = yield* DomainEvents;
    yield* notes.drop(payload.ids);
    yield* events.announce("notes.sync", { drop: payload.ids });
    return { ok: true };
  }),
};

/** Vault methods never show or touch provider keys (scope `llm`); a changed secret drops the MCP connections that used it. */
export const vaultHandlers = {
  "vault.list": Effect.fn("Rpc.vault.list")(function* (_payload: Payload<"vault.list">) {
    const vault = yield* Vault;
    return (yield* vault.listMeta()).filter((meta) => meta.scopes !== "llm");
  }),
  "vault.set": Effect.fn("Rpc.vault.set")(function* (payload: Payload<"vault.set">) {
    const vault = yield* Vault;
    const mcp = yield* Mcp;
    if (
      (yield* vault.listMeta()).some((meta) => meta.name === payload.name && meta.scopes === "llm")
    ) {
      return yield* new RpcFailure({
        code: "request_failed",
        message: `secret_exists:${payload.name}`,
      });
    }
    yield* vault
      .set(payload.name, payload.value, payload.description, payload.scopes, payload.origin)
      .pipe(Effect.mapError(toRpcFailure));
    yield* mcp.invalidateSecret(payload.name).pipe(Effect.mapError(toRpcFailure));
    return { name: payload.name, saved: true };
  }),
  "vault.update": Effect.fn("Rpc.vault.update")(function* (payload: Payload<"vault.update">) {
    const vault = yield* Vault;
    const mcp = yield* Mcp;
    yield* vault
      .update(payload.name, {
        rename: payload.rename,
        value: payload.value,
        description: payload.description,
        origin: payload.origin,
      })
      .pipe(Effect.mapError(toRpcFailure));
    yield* mcp.invalidateSecret(payload.name).pipe(Effect.mapError(toRpcFailure));
    if (payload.rename)
      yield* mcp.invalidateSecret(payload.rename).pipe(Effect.mapError(toRpcFailure));
    return { name: payload.rename ?? payload.name, saved: true };
  }),
  "vault.delete": Effect.fn("Rpc.vault.delete")(function* (payload: Payload<"vault.delete">) {
    const vault = yield* Vault;
    const mcp = yield* Mcp;
    const deleted = yield* vault.delete(payload.name);
    if (deleted) yield* mcp.invalidateSecret(payload.name).pipe(Effect.mapError(toRpcFailure));
    return { deleted };
  }),
};
