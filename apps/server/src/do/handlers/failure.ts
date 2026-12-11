import { RpcFailure } from "@kiko/protocol";
import * as Predicate from "effect/Predicate";

/** Any handler failure as the protocol's RpcFailure, keeping a domain error's code when it has one. */
export const toRpcFailure = (cause: unknown): RpcFailure =>
  new RpcFailure({
    code:
      Predicate.isObject(cause) && typeof cause.code === "string" ? cause.code : "request_failed",
    message:
      Predicate.isObject(cause) && typeof cause.message === "string"
        ? cause.message
        : String(cause),
  });
