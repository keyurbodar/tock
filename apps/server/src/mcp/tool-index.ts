import { sanitizeFtsQuery } from "../lib/sql.js";
import { clipOneLine } from "../lib/text.js";
import type { McpServerRecord } from "../types.js";
import {
  isToolAllowed,
  type McpToolDef,
  type McpToolPolicy,
  type McpToolSummary,
} from "./policy.js";

export class McpToolIndex {
  private readonly sql: SqlStorage;

  constructor(sql: SqlStorage) {
    this.sql = sql;
  }

  clear(serverName: string): void {
    this.sql.exec(`DELETE FROM tock_mcp_tools WHERE server_name = ?`, serverName);
    this.sql.exec(`DELETE FROM tock_mcp_tools_fts WHERE server_name = ?`, serverName);
  }

  pruneDisallowed(serverName: string, policy: McpToolPolicy): number | null {
    const existing = this.sql
      .exec<{ tool_name: string }>(
        `SELECT tool_name FROM tock_mcp_tools WHERE server_name = ?`,
        serverName,
      )
      .toArray();
    if (existing.length === 0) return null;
    let kept = 0;
    for (const row of existing) {
      const toolName = String(row.tool_name);
      if (!isToolAllowed(toolName, policy)) {
        this.sql.exec(
          `DELETE FROM tock_mcp_tools WHERE server_name = ? AND tool_name = ?`,
          serverName,
          toolName,
        );
        this.sql.exec(
          `DELETE FROM tock_mcp_tools_fts WHERE server_name = ? AND tool_name = ?`,
          serverName,
          toolName,
        );
      } else {
        kept++;
      }
    }
    return kept;
  }

  replace(
    serverName: string,
    policy: McpToolPolicy,
    rawTools: readonly McpToolDef[],
  ): McpToolDef[] {
    const filtered = rawTools
      .filter((t) => isToolAllowed(t.name, policy))
      .map((t) => ({ ...t, serverName }));
    const now = Date.now();
    this.clear(serverName);
    for (const tool of filtered) {
      this.sql.exec(
        `INSERT INTO tock_mcp_tools (server_name, tool_name, description, input_schema_json, read_only, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        serverName,
        tool.name,
        tool.description,
        JSON.stringify(tool.inputSchema),
        tool.readOnly ? 1 : 0,
        now,
      );
      const tokenizedName = tool.name.replace(/[_.-]+/g, " ");
      const ftsDescription = tool.description
        ? `${tool.description} ${tokenizedName}`
        : tokenizedName;
      this.sql.exec(
        `INSERT INTO tock_mcp_tools_fts (server_name, tool_name, description) VALUES (?, ?, ?)`,
        serverName,
        tool.name,
        ftsDescription,
      );
    }
    return filtered;
  }

  count(serverName?: string): number {
    const row = serverName
      ? this.sql
          .exec<{ n: number }>(
            `SELECT COUNT(*) AS n FROM tock_mcp_tools WHERE server_name = ?`,
            serverName,
          )
          .one()
      : this.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM tock_mcp_tools`).one();
    return Number(row.n ?? 0);
  }

  list(serverName: string, policy: McpToolPolicy): McpToolDef[] {
    const rows = this.sql
      .exec(
        `SELECT server_name, tool_name, description, input_schema_json, read_only
         FROM tock_mcp_tools
         WHERE server_name = ?
         ORDER BY tool_name ASC`,
        serverName,
      )
      .toArray();
    const out: McpToolDef[] = [];
    for (const r of rows) {
      const name = String(r.tool_name);
      if (!isToolAllowed(name, policy)) continue;
      let inputSchema: Record<string, unknown> = { type: "object", properties: {} };
      try {
        inputSchema = JSON.parse(String(r.input_schema_json ?? "{}")) as Record<string, unknown>;
      } catch {
        inputSchema = { type: "object", properties: {} };
      }
      out.push({
        serverName: String(r.server_name),
        name,
        description: String(r.description ?? ""),
        inputSchema,
        readOnly: Number(r.read_only) === 1,
      });
    }
    return out;
  }

  search(
    query: string,
    getServer: (name: string) => McpServerRecord | undefined,
    opts?: { serverName?: string; limit?: number },
  ): { matches: McpToolSummary[]; tools: McpToolDef[] } {
    const ftsQuery = sanitizeFtsQuery(query, { maxTokens: 12 });
    if (!ftsQuery) return { matches: [], tools: [] };
    const topSchemaLimit = Math.max(1, Math.min(25, Math.floor(opts?.limit ?? 5)));
    const maxCompactHits = Math.max(topSchemaLimit * 4, 20);
    const serverClause = opts?.serverName ? " AND t.server_name = ?" : "";
    const params: SqlStorageValue[] = opts?.serverName
      ? [ftsQuery, opts.serverName, maxCompactHits]
      : [ftsQuery, maxCompactHits];
    const rows = this.sql
      .exec(
        `SELECT t.server_name, t.tool_name, t.description, t.input_schema_json, t.read_only
         FROM tock_mcp_tools_fts f
         JOIN tock_mcp_tools t
           ON t.server_name = f.server_name AND t.tool_name = f.tool_name
         JOIN tock_mcp_servers s
           ON s.name = t.server_name AND s.enabled = 1
         WHERE tock_mcp_tools_fts MATCH ?${serverClause}
         ORDER BY bm25(tock_mcp_tools_fts) ASC
         LIMIT ?`,
        ...params,
      )
      .toArray();

    const matches: McpToolSummary[] = [];
    const tools: McpToolDef[] = [];
    for (const r of rows) {
      const serverName = String(r.server_name);
      const name = String(r.tool_name);
      const server = getServer(serverName);
      if (!server || !isToolAllowed(name, server)) continue;
      const description = String(r.description ?? "");
      const readOnly = Number(r.read_only) === 1;
      matches.push({ serverName, name, description: clipOneLine(description, 160), readOnly });
      if (tools.length < topSchemaLimit) {
        let inputSchema: Record<string, unknown>;
        try {
          inputSchema = JSON.parse(String(r.input_schema_json ?? "{}")) as Record<string, unknown>;
        } catch (err) {
          throw new Error(
            `corrupt_mcp_tool_schema:${serverName}/${name}:${err instanceof Error ? err.message : String(err)}`,
          );
        }
        tools.push({ serverName, name, description, inputSchema, readOnly });
      }
    }
    return { matches, tools };
  }

  getReadOnly(serverName: string, toolName: string): boolean | null {
    const row = this.sql
      .exec<{ read_only: number }>(
        `SELECT read_only FROM tock_mcp_tools WHERE server_name = ? AND tool_name = ? LIMIT 1`,
        serverName,
        toolName,
      )
      .toArray()[0];
    return row === undefined ? null : Number(row.read_only) === 1;
  }

  isReadOnly(serverName: string, toolName: string): boolean {
    return this.getReadOnly(serverName, toolName) === true;
  }
}
