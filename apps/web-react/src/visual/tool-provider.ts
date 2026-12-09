import { rpc } from "~/lib/rpc"

export type KikoToolProvider = Record<
  string,
  (args: Record<string, unknown>) => Promise<unknown>
>

/**
 * Live Kiko RPC ToolProvider for OpenUI Lang `Query()` and `Mutation()` calls.
 * Allows generated visuals to fetch real-time workspace files, routines, connectors,
 * plugins, and skills, or trigger safe mutations directly from interactive UI controls.
 */
export function createKikoToolProvider(): KikoToolProvider {
  return {
    list_files: async (args) => {
      const limit = typeof args.limit === "number" ? Math.min(100, Math.max(1, args.limit)) : 25
      const files = await rpc.call("file.list", {})
      return files.slice(0, limit).map((f) => ({
        id: f.id,
        name: f.name,
        mimeType: f.mime ?? "",
        size: f.size ?? 0,
        createdAt: f.createdAt,
      }))
    },

    list_routines: async () => {
      const routines = await rpc.call("routine.list", {})
      return routines.map((r) => ({
        id: r.id,
        name: r.name,
        schedule: r.schedule,
        enabled: Boolean(r.enabled),
        lastStatus: r.lastStatus ?? null,
        nextRunAt: r.nextRunAt ?? null,
      }))
    },

    list_mcp_servers: async () => {
      const servers = await rpc.call("mcp.list", {})
      return servers.map((s) => ({
        id: s.id,
        name: s.name,
        enabled: Boolean(s.enabled),
        connectionState: s.connectionState ?? "disconnected",
        toolCount: s.toolCount ?? 0,
      }))
    },

    list_plugins: async () => {
      const plugins = await rpc.call("plugin.list", {})
      return plugins.map((p) => ({
        slug: p.slug,
        name: p.name,
        description: p.description,
        enabled: p.enabled !== false,
      }))
    },

    list_skills: async () => {
      const skills = await rpc.call("skill.list", {})
      return skills.map((s) => ({
        name: s.name,
        description: s.description,
        source: s.source,
      }))
    },

    toggle_routine: async (args) => {
      const id = typeof args.id === "string" ? args.id.trim() : ""
      if (!id) throw new Error("toggle_routine requires a routine id")
      const enabled = Boolean(args.enabled)
      const routines = await rpc.call("routine.list", {})
      const existing = routines.find((r) => r.id === id)
      if (!existing) throw new Error(`Routine ${id} not found`)
      await rpc.call("routine.upsert", {
        ...existing,
        enabled,
      } as never)
      return { ok: true, id, enabled }
    },

    run_routine: async (args) => {
      const id = typeof args.id === "string" ? args.id.trim() : ""
      if (!id) throw new Error("run_routine requires a routine id")
      await rpc.call("routine.runNow", { routineId: id })
      return { ok: true, id, triggered: true }
    },
  }
}
