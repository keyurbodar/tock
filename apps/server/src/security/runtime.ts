import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Signature from "effect/crypto/Signature";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import type { Env } from "../env.js";
import * as AccessVerifier from "./AccessVerifier.js";

/** The Worker isolate's one runtime: services here are built once per isolate, never per request. */
export const workerRuntime = ManagedRuntime.make(
  AccessVerifier.layer.pipe(
    Layer.provide(Signature.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto))),
    Layer.provide(FetchHttpClient.layer),
  ),
);

export type AuthOutcome = { readonly ok: true; readonly owner: string } | { readonly ok: false; readonly reason: string };

/** Promise boundary for Worker-edge code that is not an Effect yet (`http/mcp.ts`). */
export const authenticateRequest = (request: Request, env: Env): Promise<AuthOutcome> =>
  workerRuntime.runPromise(
    AccessVerifier.AccessVerifier.use((verifier) => verifier.verify(request, env)).pipe(
      Effect.map((owner): AuthOutcome => ({ ok: true, owner })),
      Effect.catchTags({ AccessDenied: (denied) => Effect.succeed<AuthOutcome>({ ok: false, reason: denied.reason }) }),
    ),
  );
