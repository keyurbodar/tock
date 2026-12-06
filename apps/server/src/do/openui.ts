import type { DeliverableStore } from "../duet/deliverables.js";
import type { TaskRecord, TaskStore } from "../duet/tasks.js";
import type { McpHub } from "../mcp/mcp.js";
import type { UnifiedMemory } from "../memory/memory.js";
import type { SkillStore } from "../memory/skills.js";
import type { FileStore } from "../persistence/files.js";
import type { SettingsStore } from "../persistence/settings.js";
import type { SubagentPool } from "../runtime/subagents.js";
import type { RoutineStore } from "../scheduling/routines.js";

const READ_ONLY_BUILTINS = new Set([
  "system_status",
  "tasks_list",
  "routines_list",
  "memory_search",
  "sessions_list",
  "files_list",
  "deliverables_list",
  "skills_list",
  "mcp_servers_list",
]);

const ALLOWED_TASK_FILTER_STATUSES = new Set([
  "all",
  "active",
  "proposed",
  "working",
  "needs_input",
  "suggested_done",
  "to_do",
  "completed",
  "dismissed",
]);

const ALLOWED_TASK_UPDATE_STATUSES = new Set([
  "proposed",
  "working",
  "needs_input",
  "suggested_done",
  "to_do",
  "completed",
  "dismissed",
]);

export interface OpenUIToolDeps {
  readonly settingsStore: SettingsStore;
  readonly subagents: SubagentPool;
  readonly mcp: McpHub;
  readonly skills: SkillStore;
  readonly files: FileStore;
  readonly tasks: TaskStore;
  readonly routines: RoutineStore;
  readonly memory: UnifiedMemory;
  readonly deliverables: DeliverableStore;
  readonly listSessions: () => Promise<unknown>;
  readonly announce: (event: string, payload: unknown) => void;
}

/** Executes an authenticated OpenUI Query() or Mutation() tool call inside this owner's DO. */
export async function callOpenUITool(
  deps: OpenUIToolDeps,
  toolName: string,
  args: Record<string, unknown> = {},
  readOnly = false,
): Promise<{ readonly status: number; readonly bodyJson: string }> {
  const ok = (data: unknown) => ({ status: 200, bodyJson: JSON.stringify({ ok: true, data }) });
  const fail = (status: number, error: string) => ({ status, bodyJson: JSON.stringify({ ok: false, error }) });

  if (readOnly && !toolName.startsWith("mcp:") && !READ_ONLY_BUILTINS.has(toolName)) {
    return fail(403, `openui_query_readonly_violation:${toolName}`);
  }
  const safeArgs = args && typeof args === "object" && !Array.isArray(args) ? args : {};
  const str = (key: string) => (typeof safeArgs[key] === "string" ? safeArgs[key].trim() : "");
  const num = (key: string, fallback: number, min: number, max: number) => {
    const n = Number(safeArgs[key]);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
  };

  try {
    switch (toolName) {
      case "system_status": {
        const settings = deps.settingsStore.get();
        const now = Date.now();
        return ok({
          ok: true,
          timestamp: now,
          isoTime: new Date(now).toISOString(),
          activeSubagents: deps.subagents.runningCount,
          mcpServers: deps.mcp.listServers().length,
          skills: deps.skills.list().length,
          files: deps.files.list().length,
          tasksOpen: deps.tasks.list({ status: "active", limit: 200 }).length,
          routinesEnabled: deps.routines.list().filter((r) => r.enabled).length,
          model: settings.model,
          timezone: settings.timezone,
        });
      }
      case "tasks_list": {
        const rawStatus = str("status") || "all";
        const status = (ALLOWED_TASK_FILTER_STATUSES.has(rawStatus) ? rawStatus : "all") as Parameters<
          typeof deps.tasks.list
        >[0] extends infer P
          ? P extends { status?: infer S }
            ? S
            : never
          : never;
        const limit = num("limit", 50, 1, 100);
        const tasks = deps.tasks.list({ status, limit });
        const openCount = tasks.filter((t) => t.status !== "completed" && t.status !== "dismissed").length;
        const doneCount = tasks.filter((t) => t.status === "completed").length;
        return ok({ tasks, total: tasks.length, openCount, doneCount });
      }
      case "task_create": {
        const title = str("title");
        if (!title) return fail(400, "task_title_required");
        const description = str("description") || undefined;
        const rawStatus = str("status");
        const status = rawStatus === "proposed" || rawStatus === "working" || rawStatus === "to_do" ? rawStatus : "to_do";
        const task = deps.tasks.propose({ title, description, status, source: "openui" });
        deps.announce("task.updated", task);
        return ok({ task });
      }
      case "task_update": {
        const id = str("id");
        const rawStatus = str("status");
        if (!id || !ALLOWED_TASK_UPDATE_STATUSES.has(rawStatus)) {
          return fail(400, "invalid_task_update");
        }
        const task = deps.tasks.decideByOwner(id, rawStatus as TaskRecord["status"]);
        deps.announce("task.updated", task);
        return ok({ task });
      }
      case "routines_list": {
        const routines = deps.routines.list();
        return ok({
          routines,
          total: routines.length,
          enabledCount: routines.filter((r) => r.enabled).length,
        });
      }
      case "routine_toggle": {
        const id = str("id");
        const existing = id ? deps.routines.get(id) : undefined;
        if (!existing) return fail(404, "routine_not_found");
        const nextEnabled = typeof safeArgs.enabled === "boolean" ? safeArgs.enabled : !existing.enabled;
        const routine = await deps.routines.upsert(
          {
            id: existing.id,
            name: existing.name,
            schedule: existing.schedule,
            scheduleType: existing.scheduleType,
            prompt: existing.prompt,
            checkScript: existing.checkScript ?? null,
            quietIfUnchanged: existing.quietIfUnchanged,
            enabled: nextEnabled,
            channelId: existing.channelId,
            watchKind: existing.watchKind,
            watchTarget: existing.watchTarget,
            autoDeleteOnMatch: existing.autoDeleteOnMatch,
            surfaceId: existing.surfaceId,
          },
          deps.settingsStore.get().timezone,
        );
        return ok({ routine });
      }
      case "memory_search": {
        const query = str("query");
        const limit = num("limit", 10, 1, 30);
        const items = query ? deps.memory.search(query, limit) : [];
        return ok({ items, total: items.length });
      }
      case "sessions_list": {
        const res = await deps.listSessions();
        const sessions = Array.isArray(res)
          ? res
          : ((res as { threads?: unknown[]; sessions?: unknown[] }).threads ??
              (res as { sessions?: unknown[] }).sessions ??
              []);
        return ok({ sessions, total: sessions.length });
      }
      case "files_list": {
        const sessionId = str("sessionId") || undefined;
        const files = deps.files.list(sessionId);
        return ok({ files, total: files.length });
      }
      case "deliverables_list": {
        const limit = num("limit", 30, 1, 100);
        const deliverables = deps.deliverables.list({ limit });
        return ok({ deliverables, total: deliverables.length });
      }
      case "skills_list": {
        const skills = deps.skills.list();
        return ok({ skills, total: skills.length });
      }
      case "mcp_servers_list": {
        const servers = deps.mcp.listServerViews();
        return ok({ servers, total: servers.length });
      }
      case "mcp_call": {
        const server = str("server");
        const tool = str("tool");
        const callArgs =
          safeArgs.args && typeof safeArgs.args === "object" && !Array.isArray(safeArgs.args)
            ? (safeArgs.args as Record<string, unknown>)
            : {};
        if (!server || !tool) return fail(400, "mcp_server_and_tool_required");
        const data = await deps.mcp.callTool(server, tool, callArgs);
        return ok(data);
      }
      default: {
        if (toolName.startsWith("mcp:")) {
          const parts = toolName.split(":");
          const server = parts[1]?.trim() ?? "";
          const tool = parts.slice(2).join(":").trim();
          if (server && tool) {
            if (readOnly && !(await deps.mcp.isToolReadOnly(server, tool))) {
              return fail(403, `openui_query_mcp_not_readonly:${server}:${tool}`);
            }
            const data = await deps.mcp.callTool(server, tool, safeArgs);
            return ok(data);
          }
        }
        return fail(404, `unknown_openui_tool:${toolName}`);
      }
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    return fail(500, msg.slice(0, 300));
  }
}
