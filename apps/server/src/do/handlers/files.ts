import * as Effect from "effect/Effect";
import { Workspace } from "../../files/Workspace.js";
import { channelIdFromWorkspacePath, normalizeWorkspacePath } from "../../files/workspace-tree.js";
import { DomainEvents } from "../../platform/DomainEvents.js";
import { toRpcFailure } from "./failure.js";
import type { Payload } from "./types.js";

const normalized = (path: string) => Effect.try({ try: () => normalizeWorkspacePath(path), catch: toRpcFailure });

/** Tells every client which workspace path changed, so open file views refresh. */
const announceUpdated = Effect.fn("Rpc.workspace.announce")(function* (
  path: string,
  action: "write" | "move" | "delete",
  extra?: { readonly toPath: string },
) {
  const events = yield* DomainEvents;
  const channelId = channelIdFromWorkspacePath(extra?.toPath ?? path) ?? channelIdFromWorkspacePath(path);
  yield* events.announce("workspace.updated", { path, ...extra, action, channelId });
});

export const workspaceHandlers = {
  "workspace.list": Effect.fn("Rpc.workspace.list")(function* (payload: Payload<"workspace.list">) {
    const workspace = yield* Workspace;
    const opts = payload.includeScratch !== undefined ? { includeScratch: payload.includeScratch } : undefined;
    return {
      files: yield* workspace.list(payload.prefix, opts).pipe(Effect.mapError(toRpcFailure)),
      folders: yield* workspace.listFolders(payload.prefix, opts).pipe(Effect.mapError(toRpcFailure)),
    };
  }),
  "workspace.read": Effect.fn("Rpc.workspace.read")(function* (payload: Payload<"workspace.read">) {
    const workspace = yield* Workspace;
    const norm = yield* normalized(payload.path);
    const entry = yield* workspace.readEntry(norm).pipe(Effect.mapError(toRpcFailure));
    if (!entry) {
      return { path: norm, content: null, size: 0, updatedAt: 0, ...(payload.includeHistory ? { revisions: [] } : {}) };
    }
    return {
      ...entry,
      ...(payload.includeHistory ? { revisions: yield* workspace.history(entry.path).pipe(Effect.mapError(toRpcFailure)) } : {}),
    };
  }),
  "workspace.write": Effect.fn("Rpc.workspace.write")(function* (payload: Payload<"workspace.write">) {
    const workspace = yield* Workspace;
    const written = yield* workspace.write(payload.path, payload.content).pipe(Effect.mapError(toRpcFailure));
    yield* announceUpdated(written.path, "write");
    return written;
  }),
  "workspace.move": Effect.fn("Rpc.workspace.move")(function* (payload: Payload<"workspace.move">) {
    const workspace = yield* Workspace;
    const moved = yield* workspace.move(payload.fromPath, payload.toPath).pipe(Effect.mapError(toRpcFailure));
    yield* announceUpdated(moved.from, "move", { toPath: moved.to });
    return moved;
  }),
  "workspace.mkdir": Effect.fn("Rpc.workspace.mkdir")(function* (payload: Payload<"workspace.mkdir">) {
    const workspace = yield* Workspace;
    const created = yield* workspace.mkdir(payload.path).pipe(Effect.mapError(toRpcFailure));
    yield* announceUpdated(created.path, "write");
    return created;
  }),
  "workspace.delete": Effect.fn("Rpc.workspace.delete")(function* (payload: Payload<"workspace.delete">) {
    const workspace = yield* Workspace;
    const norm = yield* normalized(payload.path);
    const { deleted, deletedCount } = yield* workspace
      .deleteDetailed(norm, { recursive: payload.recursive })
      .pipe(Effect.mapError(toRpcFailure));
    if (deleted) yield* announceUpdated(norm, "delete");
    return { deleted, deletedCount };
  }),
  "workspace.rollback": Effect.fn("Rpc.workspace.rollback")(function* (payload: Payload<"workspace.rollback">) {
    const workspace = yield* Workspace;
    const entry = yield* workspace.rollback(payload.path, payload.revisionId).pipe(Effect.mapError(toRpcFailure));
    const content = (yield* workspace.read(entry.path).pipe(Effect.mapError(toRpcFailure))) ?? "";
    yield* announceUpdated(entry.path, "write");
    return { path: entry.path, content, size: entry.size, updatedAt: entry.updatedAt };
  }),
};
