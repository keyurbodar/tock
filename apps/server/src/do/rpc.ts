import type { RequestTag } from "@kiko/protocol";
import {
  disconnectProvider,
  getProviderOAuthStatus,
  listPiProviders,
  startProviderOAuth,
  submitProviderOAuthPrompt,
  validateAndSaveProviderApiKey,
} from "../runtime/provider-auth.js";
import { searchMcpRegistry } from "../mcp/catalog-shared.js";
import { mcpServerView } from "../mcp/policy.js";
import type { ClientFrame } from "../types.js";
import { cancelSubagentTask, refreshArtifactWithBroadcast, type KikoContext } from "./context.js";
import * as ops from "./session-ops.js";

/**
 * One request from a client: the transport decoded the payload with the `Requests` schema table,
 * so the tag picks the work and nothing is re-validated here.
 */
export async function dispatchRpcRequest(
  ctx: KikoContext,
  tag: RequestTag,
  body: Record<string, unknown>,
): Promise<unknown> {
  const frame = { ...body, type: tag } as ClientFrame;
  switch (frame.type) {
    case "providers.list":
      await ctx.modelsReadyNow();
      return await listPiProviders(ctx.models, ctx.credentials);
    case "providers.setApiKey": {
      await ctx.modelsReadyNow();
      const saved = await validateAndSaveProviderApiKey(
        ctx.models,
        ctx.credentials,
        frame.providerId,
        frame.apiKey,
      );
      await ops.syncDefaultModelOnProviderConnect(ctx, frame.providerId);
      ctx.announce("domain.changed", { domain: "models", action: "upsert", id: frame.providerId });
      return saved;
    }
    case "providers.oauthStart":
      await ctx.modelsReadyNow();
      return await startProviderOAuth(ctx.models, frame.providerId);
    case "providers.oauthSubmit": {
      const res = await submitProviderOAuthPrompt(frame.flowId, frame.value);
      if (res.status === "completed") {
        await ops.syncDefaultModelOnProviderConnect(ctx, res.providerId);
        ctx.announce("domain.changed", { domain: "models", action: "upsert", id: res.providerId });
      }
      return res;
    }
    case "providers.oauthStatus": {
      const res = getProviderOAuthStatus(frame.flowId);
      if (res.status === "completed") {
        await ops.syncDefaultModelOnProviderConnect(ctx, res.providerId);
        ctx.announce("domain.changed", { domain: "models", action: "upsert", id: res.providerId });
      }
      return res;
    }
    case "providers.disconnect": {
      await ctx.modelsReadyNow();
      const res = await disconnectProvider(ctx.models, frame.providerId);
      ctx.announce("domain.changed", { domain: "models", action: "delete", id: frame.providerId });
      return res;
    }
    case "mcp.upsert": {
      const view = mcpServerView(
        await ctx.domain.runPromise(ctx.mcp.upsertServer(frame.name, frame.url, frame.headers, frame.authMode, {
          allowTools: frame.allowTools,
          denyTools: frame.denyTools,
        })),
      );
      ctx.announce("domain.changed", { domain: "mcp", action: "upsert", id: view.name });
      return view;
    }
    case "mcp.connectOAuth": {
      const res = await ctx.domain.runPromise(ctx.mcp.connectOAuth(frame.name, frame.url, frame.callbackHost));
      ctx.announce("domain.changed", { domain: "mcp", action: "upsert", id: frame.name });
      return res;
    }
    case "mcp.freshSignIn": {
      const res = await ctx.domain.runPromise(ctx.mcp.freshSignIn(frame.idOrName, frame.callbackHost));
      ctx.announce("domain.changed", { domain: "mcp", action: "refresh", id: frame.idOrName });
      return res;
    }
    case "mcp.reconnect": {
      const res = await ctx.domain.runPromise(ctx.mcp.reconnect(frame.idOrName, frame.callbackHost));
      ctx.announce("domain.changed", { domain: "mcp", action: "refresh", id: frame.idOrName });
      return res;
    }
    case "mcp.tools":
      return { tools: await ctx.domain.runPromise(ctx.mcp.discoverTools(frame.serverName, frame.force ?? false)) };
    case "mcp.composioToolkit": {
      const res = await ctx.domain.runPromise(ctx.mcp.manageComposioToolkit(frame.slug, frame.action ?? "connect"));
      ctx.announce("domain.changed", { domain: "catalog", action: "refresh" });
      return res;
    }
    case "mcp.registrySearch":
      return await searchMcpRegistry(frame.query, frame.cursor);
    case "catalog.sources.list":
      return ctx.domain.runSync(ctx.catalog.listSources());
    case "catalog.sources.add":
      return await ctx.domain.runPromise(ctx.catalog.addSource({ kind: frame.kind, label: frame.label, url: frame.url }));
    case "catalog.sources.toggle":
      return ctx.domain.runSync(ctx.catalog.toggleSource(frame.id, { enabled: frame.enabled, autoSync: frame.autoSync }));
    case "catalog.sources.remove": {
      const deleted = ctx.domain.runSync(ctx.catalog.removeSource(frame.id));
      if (deleted && frame.uninstallPlugins !== false) {
        const removedCount = ctx.domain.runSync(ctx.plugins.uninstallBySource(frame.id));
        if (removedCount > 0) {
          ctx.announce("domain.changed", { domain: "plugins", action: "delete", id: frame.id });
          ctx.announce("domain.changed", { domain: "skills", action: "refresh" });
        }
      }
      return { deleted };
    }
    case "catalog.explore":
      return await ctx.domain.runPromise(ctx.catalog.explore({
        query: frame.query,
        kind: frame.kind,
        category: frame.category,
        forceRefresh: frame.forceRefresh,
      }));
    case "catalog.refresh":
      return await ctx.domain.runPromise(ctx.catalog.refresh(frame.sourceId));
    case "catalog.tools":
      return { tools: await ctx.domain.runPromise(ctx.catalog.fetchItemTools(frame.itemId)) };
    case "catalog.inspectPlugin":
      return await ctx.domain.runPromise(ctx.plugins.inspectRemote({ slug: frame.slug, repoUrl: frame.repoUrl }));
    case "catalog.readRepoFile":
      return await ctx.domain.runPromise(ctx.plugins.readRemoteFile(frame.repoUrl, frame.path));
    case "plugin.list":
      return ctx.domain.runSync(ctx.plugins.list());
    case "plugin.install":
      return await ctx.domain.runPromise(ctx.plugins.install({
        slug: frame.slug,
        repoUrl: frame.repoUrl,
        sourceId: frame.sourceId,
      }));
    case "plugin.toggle":
      return ctx.domain.runSync(ctx.plugins.toggle(frame.slug, frame.enabled));
    case "plugin.uninstall":
      return { deleted: ctx.domain.runSync(ctx.plugins.uninstall(frame.slug)) };
    case "plugin.refresh":
      return await ctx.domain.runPromise(ctx.plugins.refresh(frame.slug));
    case "plugin.readFile":
      return await ctx.domain.runPromise(ctx.plugins.readFile(frame.slug, frame.path));
    case "plugin.upload":
      return await ctx.domain.runPromise(ctx.plugins.uploadArchive(frame.filename, frame.contentBase64));
    case "subagent.list": {
      if (frame.childThreadId) {
        const record = ctx.subagents.getByChildThreadId(frame.childThreadId);
        const parent = ctx.domain.runSync(ctx.threads.parentOf(frame.childThreadId));
        const parentId = frame.parentThreadId ?? record?.parentThreadId;
        const subagents = parentId
          ? ctx.subagents.listByParent(parentId)
          : record
            ? [record]
            : [];
        return { subagents, parent };
      }
      if (frame.parentThreadId) {
        return {
          subagents: ctx.subagents.listByParent(frame.parentThreadId),
          parent: ctx.domain.runSync(ctx.threads.parentOf(frame.parentThreadId)),
        };
      }
      return { subagents: [], parent: null };
    }
    case "subagent.stop": {
      const slot = ctx.subagents.getByTaskId(frame.taskId);
      const active = Boolean(slot && (slot.status === "queued" || slot.status === "running"));
      if (active && slot) {
        await cancelSubagentTask(ctx, frame.taskId, slot.conversationId);
        ctx.subagents.release(frame.taskId, { status: "cancelled", summary: "Stopped by user" });
      }
      return { stopped: active, taskId: frame.taskId };
    }
    case "subagent.stopAll": {
      const active = ctx.subagents.listActiveByParent(frame.parentThreadId);
      for (const sub of active) {
        await cancelSubagentTask(ctx, sub.taskId, sub.conversationId);
        ctx.subagents.release(sub.taskId, { status: "cancelled", summary: "Stopped by user" });
      }
      return { stoppedIds: active.map((s) => s.taskId) };
    }
    case "artifact.list":
      return { artifacts: ctx.artifacts.list(frame.channelId) };
    case "artifact.get":
      return { artifact: ctx.artifacts.get(frame.artifactId) ?? null };
    case "artifact.theme.update": {
      const artifact = await ctx.artifacts.updateTheme(frame.artifactId, frame.theme);
      ctx.announce("artifact.updated", {
        artifactId: artifact.id,
        action: "theme",
        channelId: artifact.channelId,
        publishedVersion: artifact.publishedVersion,
        artifact,
      });
      return { artifact };
    }
    case "artifact.refresh":
      return await refreshArtifactWithBroadcast(ctx, frame.artifactId);
    case "artifact.publish": {
      const version = await ctx.artifacts.publish(frame.artifactId, frame.summary ?? "");
      const artifact = ctx.artifacts.get(frame.artifactId)!;
      ctx.announce("artifact.updated", {
        artifactId: artifact.id,
        action: "publish",
        channelId: artifact.channelId,
        publishedVersion: artifact.publishedVersion,
        artifact,
      });
      return { version, artifact };
    }
    case "artifact.versions":
      return { versions: ctx.artifacts.listVersions(frame.artifactId) };
    case "artifact.rollback": {
      const version = await ctx.artifacts.rollback(frame.artifactId, frame.version);
      const artifact = ctx.artifacts.get(frame.artifactId)!;
      ctx.announce("artifact.updated", {
        artifactId: artifact.id,
        action: "rollback",
        channelId: artifact.channelId,
        publishedVersion: artifact.publishedVersion,
        artifact,
      });
      return { version, artifact };
    }
    case "artifact.delete": {
      const existing = ctx.artifacts.get(frame.artifactId);
      const deleted = await ctx.artifacts.delete(frame.artifactId);
      if (deleted) {
        ctx.announce("artifact.updated", {
          artifactId: frame.artifactId,
          action: "delete",
          channelId: existing?.channelId ?? null,
          artifact: null,
        });
      }
      return { deleted };
    }
    case "skill.list":
      return ctx.domain.runSync(ctx.skills.list());
    case "skill.upsert":
      return ctx.domain.runSync(ctx.skills.upsert({
        name: frame.name,
        description: frame.description,
        bodyMd: frame.bodyMd,
        files: frame.files,
      }));
    case "skill.update":
      return ctx.domain.runSync(ctx.skills.update(frame.name, { description: frame.description, bodyMd: frame.bodyMd }));
    case "skill.import":
      return await ctx.domain.runPromise(ctx.skills.importSource(frame.source));
    case "skill.delete":
      return { deleted: ctx.domain.runSync(ctx.skills.delete(frame.name)) };
  }
}
