import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Signature from "effect/crypto/Signature";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as AccessVerifier from "./AccessVerifier.js";

/** The Worker isolate's one runtime: services here are built once per isolate, never per request. */
export const workerRuntime = ManagedRuntime.make(
  AccessVerifier.layer.pipe(
    Layer.provide(Signature.layerWebCrypto),
    Layer.provide(FetchHttpClient.layer),
    Layer.provideMerge(SecureRandom.layerWebCrypto),
  ),
);
