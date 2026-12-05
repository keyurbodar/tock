import { extractToolResult, type ToolProvider } from "@tock/protocol/openui"

interface OpenUIToolResponse {
  readonly ok?: boolean
  readonly data?: unknown
  readonly error?: string
}

function isMcpContentEnvelope(value: unknown): value is { content: Array<{ type: string; text?: string }>; structuredContent?: unknown; isError?: boolean } {
  return typeof value === "object" && value !== null && Array.isArray((value as { content?: unknown }).content)
}

/**
 * Authenticated ToolProvider backing OpenUI `Query()` and `Mutation()` calls against Tock's DO.
 * Passes `readOnly: true` for automatic `Query()` evaluations so models can never trigger
 * mutating writes on mount/polling without an explicit user-clicked `@Run(mutation)` action.
 */
export function createTockOpenUIToolProvider(isMutationCall: () => boolean): ToolProvider {
  return {
    async callTool(toolName: string, args: Record<string, unknown>): Promise<unknown> {
      const readOnly = !isMutationCall()
      const res = await fetch("/api/openui/tool", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tool: toolName, args: args ?? {}, readOnly }),
      })
      const json = (await res.json().catch(() => null)) as OpenUIToolResponse | null
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error ?? `openui_tool_http_${res.status}`)
      }
      const payload = json.data
      if (isMcpContentEnvelope(payload)) {
        return extractToolResult(payload)
      }
      return payload
    },
  }
}
