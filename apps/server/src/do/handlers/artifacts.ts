import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Artifacts } from "../../files/Artifacts.js";
import { ArtifactFormulaFailed, type FormulaRunner } from "../../files/artifact-evaluate.js";
import type { DjsRuntime } from "../../runtime/djs.js";
import { DoContext } from "./DoContext.js";
import { toRpcFailure } from "./failure.js";
import type { Payload } from "./types.js";

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

/** Artifact formulas run in the Durable Object's djs sandbox, which also sees the call's params as `params`. */
export const djsFormulas =
  (djs: DjsRuntime): FormulaRunner =>
  (code, params) =>
    Effect.gen(function* () {
      const result = yield* Effect.tryPromise({
        try: () => djs.runCode(code, { ...params, params }),
        catch: (cause) => new ArtifactFormulaFailed({ detail: cause instanceof Error ? cause.message : String(cause) }),
      });
      if (!result.ok) return yield* new ArtifactFormulaFailed({ detail: result.error ?? "unknown" });
      const valueJson = result.valueJson;
      return valueJson ? Option.getOrElse(decodeJson(valueJson), (): unknown => valueJson) : null;
    }).pipe(Effect.withSpan("Artifacts.formula"));

const formulas = Effect.map(DoContext, (ctx) => djsFormulas(ctx.djs));

export const artifactHandlers = {
  "artifact.list": Effect.fn("Rpc.artifact.list")(function* (payload: Payload<"artifact.list">) {
    const artifacts = yield* Artifacts;
    return { artifacts: yield* artifacts.list(payload.channelId) };
  }),
  "artifact.get": Effect.fn("Rpc.artifact.get")(function* (payload: Payload<"artifact.get">) {
    const artifacts = yield* Artifacts;
    return { artifact: (yield* artifacts.get(payload.artifactId)) ?? null };
  }),
  "artifact.theme.update": Effect.fn("Rpc.artifact.theme.update")(function* (payload: Payload<"artifact.theme.update">) {
    const artifacts = yield* Artifacts;
    return { artifact: yield* artifacts.updateTheme(payload.artifactId, payload.theme).pipe(Effect.mapError(toRpcFailure)) };
  }),
  "artifact.refresh": Effect.fn("Rpc.artifact.refresh")(function* (payload: Payload<"artifact.refresh">) {
    const artifacts = yield* Artifacts;
    return yield* artifacts.refresh(payload.artifactId, yield* formulas).pipe(Effect.mapError(toRpcFailure));
  }),
  "artifact.publish": Effect.fn("Rpc.artifact.publish")(function* (payload: Payload<"artifact.publish">) {
    const artifacts = yield* Artifacts;
    return yield* artifacts
      .publish(payload.artifactId, payload.summary ?? "", yield* formulas)
      .pipe(Effect.mapError(toRpcFailure));
  }),
  "artifact.versions": Effect.fn("Rpc.artifact.versions")(function* (payload: Payload<"artifact.versions">) {
    const artifacts = yield* Artifacts;
    return { versions: yield* artifacts.listVersions(payload.artifactId) };
  }),
  "artifact.rollback": Effect.fn("Rpc.artifact.rollback")(function* (payload: Payload<"artifact.rollback">) {
    const artifacts = yield* Artifacts;
    return yield* artifacts.rollback(payload.artifactId, payload.version).pipe(Effect.mapError(toRpcFailure));
  }),
  "artifact.delete": Effect.fn("Rpc.artifact.delete")(function* (payload: Payload<"artifact.delete">) {
    const artifacts = yield* Artifacts;
    return { deleted: yield* artifacts.delete(payload.artifactId) };
  }),
};
