import * as Context from "effect/Context";
import type { KikoContext } from "../context.js";

/** The Durable Object's wiring, for handlers whose work lives on the DO itself: the harness, the stream hub, run state. */
export class DoContext extends Context.Service<DoContext, KikoContext>()(
  "@kiko/server/do/handlers/DoContext",
) {}
