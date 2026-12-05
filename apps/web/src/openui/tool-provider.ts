import { extractToolResult, type ToolProvider } from "@tock/protocol/openui"

interface OpenUIToolResponse {
  readonly ok?: boolean
  readonly data?: unknown
  readonly error?: string
}

const TOOL_TIMEOUT_MS = 15_000

function isMcpContentEnvelope(value: unknown): value is { content: Array<{ type: string; text?: string }>; structuredContent?: unknown; isError?: boolean } {
  return typeof value === "object" && value !== null && Array.isArray((value as { content?: unknown }).content)
}

export interface OpenUIToolCallbacks {
  readonly onQueryError?: (toolName: string, message: string) => void
  readonly onQuerySuccess?: (toolName: string) => void
}

/**
 * Authenticated ToolProvider backing OpenUI `Query()` and `Mutation()` calls against Tock's DO.
 * Passes `readOnly: true` for automatic `Query()` evaluations so models can never trigger
 * mutating writes on mount/polling without an explicit user-clicked `@Run(mutation)` action,
 * and enforces a 15s request timeout so stalled tools surface an actionable Retry banner.
 */
export function createTockOpenUIToolProvider(
  isMutationCall: () => boolean,
  callbacks?: OpenUIToolCallbacks,
): ToolProvider {
  return {
    async callTool(toolName: string, args: Record<string, unknown>): Promise<unknown> {
      const readOnly = !isMutationCall()
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), TOOL_TIMEOUT_MS)
      try {
        const res = await fetch("/api/openui/tool", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ tool: toolName, args: args ?? {}, readOnly }),
          signal: controller.signal,
        })
        const json = (await res.json().catch(() => null)) as OpenUIToolResponse | null
        if (!res.ok || !json?.ok) {
          throw new Error(json?.error ?? `openui_tool_http_${res.status}`)
        }
        if (readOnly) callbacks?.onQuerySuccess?.(toolName)
        const payload = json.data
        if (isMcpContentEnvelope(payload)) {
          return extractToolResult(payload)
        }
        return payload
      } catch (err) {
        const msg =
          err instanceof Error && err.name === "AbortError"
            ? `Timed out waiting for ${toolName}`
            : err instanceof Error
              ? err.message
              : String(err)
        if (readOnly) callbacks?.onQueryError?.(toolName, msg)
        throw new Error(msg)
      } finally {
        clearTimeout(timer)
      }
    },
  }
}
