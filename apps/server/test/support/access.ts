import * as Effect from "effect/Effect";
import type { Env } from "../../src/env.js";
import * as AccessVerifier from "../../src/security/AccessVerifier.js";
import { workerRuntime } from "../../src/security/runtime.js";

export type AuthOutcome = { readonly ok: true; readonly owner: string } | { readonly ok: false; readonly reason: string };

/** The Worker's own verdict on a request, as the routes receive it from AccessVerifier. */
export const authenticate = (request: Request, env: Env): Promise<AuthOutcome> =>
  workerRuntime.runPromise(
    AccessVerifier.AccessVerifier.use((verifier) => verifier.verify(request, env)).pipe(
      Effect.map((owner): AuthOutcome => ({ ok: true, owner })),
      Effect.catchTags({ AccessDenied: (denied) => Effect.succeed<AuthOutcome>({ ok: false, reason: denied.reason }) }),
    ),
  );
