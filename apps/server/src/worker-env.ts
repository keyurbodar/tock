import type { TockDO } from "./do/index.js";
import type { ServerEnv } from "./env.js";

export interface WorkerEnv extends Omit<ServerEnv, "TOCK_DO"> {
  TOCK_DO: DurableObjectNamespace<TockDO>;
}
