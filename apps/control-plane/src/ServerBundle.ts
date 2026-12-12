import { SERVER_BUNDLE_FILE, unpackServerBundle } from "@kiko/protocol";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { WorkerModule } from "./Cloudflare.js";

/** The packaged backend Worker that a deploy uploads, read from this Worker's own assets (`/_bundles/`). */
export interface HeadlessBundle {
  readonly mainModule: Uint8Array;
  readonly modules: ReadonlyArray<WorkerModule>;
  readonly compatibilityDate: string;
  readonly compatibilityFlags: ReadonlyArray<string>;
}

export class BundleMissing extends Schema.TaggedError<BundleMissing, { readonly brand: unique symbol }>()("BundleMissing", {
  message: Schema.String,
}) {}

/** Loads the bundle once per isolate; it is immutable for the life of a deploy. */
export class ServerBundle extends Context.Service<
  ServerBundle,
  { readonly load: (assets: Fetcher) => Effect.Effect<HeadlessBundle, BundleMissing> }
>()("@kiko/control-plane/ServerBundle") {}

/** The packed backend (`_bundles/kiko-server.bundle`, written by apps/server/scripts/package-headless.ts), in one read. */
const loadBundle = Effect.fnUntraced(function* (assets: Fetcher) {
  const bytes = yield* Effect.tryPromise({
    try: async () => {
      const res = await assets.fetch(`https://assets.local/_bundles/${SERVER_BUNDLE_FILE}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return new Uint8Array(await res.arrayBuffer());
    },
    catch: () => new BundleMissing({ message: `_bundles/${SERVER_BUNDLE_FILE} is not packaged in this deploy` }),
  });
  const bundle = unpackServerBundle(bytes);
  if (Option.isNone(bundle)) return yield* new BundleMissing({ message: `_bundles/${SERVER_BUNDLE_FILE} is not a packed backend` });
  return {
    mainModule: bundle.value.main,
    modules: bundle.value.modules,
    compatibilityDate: bundle.value.compatibilityDate,
    compatibilityFlags: bundle.value.compatibilityFlags,
  } satisfies HeadlessBundle;
});

export const layer = Layer.sync(ServerBundle, () => {
  // Keyed by binding identity (a Fetcher is an RPC stub and cannot be hashed); only successful loads are kept.
  const loaded = new WeakMap<Fetcher, HeadlessBundle>();
  return ServerBundle.of({
    load: Effect.fn("ServerBundle.load")(function* (assets: Fetcher) {
      const cached = loaded.get(assets);
      if (cached) return cached;
      const bundle = yield* loadBundle(assets);
      loaded.set(assets, bundle);
      return bundle;
    }),
  });
});
