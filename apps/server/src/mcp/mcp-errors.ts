import * as Schema from "effect/Schema";
import { SubrequestBudgetError } from "../runtime/Guards.js";
import { type SecretRefused, type VaultKeyMissing } from "../storage/Vault.js";

/** A server could not be found, reached, signed into or used. The message is the code the client shows. */
export class McpServerError extends Schema.TaggedError<McpServerError>()("McpServerError", {
  code: Schema.Literals([
    "not_found",
    "disabled",
    "connect_failed",
    "auth_required",
    "sign_in_required",
    "unresolved_secret",
    "discovery_failed",
    "tool_blocked",
    "invalid_url",
  ]),
  server: Schema.String,
  detail: Schema.String,
}) {
  override get message(): string {
    switch (this.code) {
      case "not_found":
        return `mcp_server_not_found:${this.server}`;
      case "disabled":
        return `mcp_server_disabled:${this.server}`;
      case "connect_failed":
        return `mcp_${this.server}_connect_failed: ${this.detail}`;
      case "auth_required":
        return `mcp_${this.server}_auth_required: ${this.detail}`;
      case "sign_in_required":
        return `mcp_${this.server}_sign_in_required`;
      case "unresolved_secret":
        return `mcp_${this.server}_unresolved_secret:${this.detail}`;
      case "discovery_failed":
        return `mcp_${this.server}_discovery_failed: ${this.detail}`;
      case "tool_blocked":
        return `mcp_tool_blocked:${this.server}/${this.detail}`;
      case "invalid_url":
        return `mcp_${this.server}_invalid_url: ${this.detail}`;
    }
  }
}

/** A tool call failed in a way the owner can act on (auth, rate limit, reachability). */
export class McpCallError extends Schema.TaggedError<McpCallError>()("McpCallError", {
  serverName: Schema.String,
  kind: Schema.Literals(["auth", "rate_limited", "unreachable", "tool"]),
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

/** What connecting to a server can fail with. */
export type McpConnectFailure =
  | McpServerError
  | SubrequestBudgetError
  | VaultKeyMissing
  | SecretRefused;

export type McpFailure =
  | McpServerError
  | McpCallError
  | SubrequestBudgetError
  | VaultKeyMissing
  | SecretRefused;
