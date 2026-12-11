import { RpcFailure, RpcProtocol } from "@kiko/protocol";
import * as Stream from "effect/Stream";
import { artifactHandlers } from "./artifacts.js";
import { pipelineHandlers, pushHandlers, routineHandlers } from "./automation.js";
import { chatHandlers } from "./chat.js";
import { fileHandlers, workspaceHandlers } from "./files.js";
import { mcpHandlers } from "./mcp.js";
import { memoryHandlers, notesHandlers, vaultHandlers } from "./memory.js";
import { modelHandlers } from "./models.js";
import { residualHandlers } from "./residual.js";
import { sessionHandlers } from "./session.js";
import { settingsHandlers } from "./settings.js";
import { surfaceHandlers } from "./surfaces.js";
import { taskHandlers } from "./tasks.js";
import { threadHandlers } from "./threads.js";

/** Subscriptions are served by the hibernation-safe broadcast in do/stream.ts, never through the RPC server. */
const notThroughRpcServer = () =>
  Stream.fail(new RpcFailure({ code: "streamed_method", message: "subscriptions are served by the socket broadcast" }));

/** Every RpcProtocol method's handler; the compiler rejects a missing or mistyped one. */
export const HandlersLayer = RpcProtocol.toLayer({
  ...residualHandlers,
  ...chatHandlers,
  ...sessionHandlers,
  ...taskHandlers,
  ...surfaceHandlers,
  ...settingsHandlers,
  ...modelHandlers,
  ...mcpHandlers,
  ...memoryHandlers,
  ...notesHandlers,
  ...vaultHandlers,
  ...threadHandlers,
  ...pushHandlers,
  ...pipelineHandlers,
  ...routineHandlers,
  ...workspaceHandlers,
  ...fileHandlers,
  ...artifactHandlers,
  "chat.subscribe": notThroughRpcServer,
  "events.subscribe": notThroughRpcServer,
});
