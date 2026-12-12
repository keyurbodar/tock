import * as Context from "effect/Context";
import type { Env } from "../env.js";

/** The Worker bindings and vars the Durable Object was constructed with. */
export class DoEnv extends Context.Service<DoEnv, Env>()("@kiko/server/platform/DoEnv") {}
