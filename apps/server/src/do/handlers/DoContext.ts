import * as Context from "effect/Context";
import type { KikoContext } from "../context.js";

/** The Durable Object's wiring, for handlers whose work still lives in do/rpc.ts or on the DO itself. */
export class DoContext extends Context.Service<DoContext, KikoContext>()(
  "@kiko/server/do/handlers/DoContext",
) {}
