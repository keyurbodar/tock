import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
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

/** `_bundles/manifest.json`, written by `apps/server/scripts/package-headless.ts`. */
const Manifest = Schema.Struct({
  mainModule: Schema.Literal("index.mjs"),
  compatibilityDate: Schema.String,
  compatibilityFlags: Schema.Array(Schema.String),
  modules: Schema.Array(Schema.Struct({ name: Schema.String, contentType: Schema.String })),
});
const decodeManifest = Schema.decodeUnknownEffect(Schema.fromJsonString(Manifest));

const read = (assets: Fetcher, name: string) =>
  Effect.tryPromise({
    try: async () => {
      const res = await assets.fetch(`https://assets.local/_bundles/${encodeURIComponent(name)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return new Uint8Array(await res.arrayBuffer());
    },
    catch: () => new BundleMissing({ message: `_bundles/${name} is not packaged in this deploy` }),
  });

/** Loads the bundle once per isolate; it is immutable for the life of a deploy. */
export class ServerBundle extends Context.Service<
  ServerBundle,
  { readonly load: (assets: Fetcher) => Effect.Effect<HeadlessBundle, BundleMissing> }
>()("@kiko/control-plane/ServerBundle") {}

const loadBundle = Effect.fnUntraced(function* (assets: Fetcher) {
  const manifestBytes = yield* read(assets, "manifest.json");
  const manifest = yield* decodeManifest(new TextDecoder().decode(manifestBytes)).pipe(
    Effect.mapError(() => new BundleMissing({ message: "_bundles/manifest.json is invalid" })),
  );
  const [mainModule, modules] = yield* Effect.all(
    [
      read(assets, "kiko-server.mjs"),
      Effect.forEach(manifest.modules, (spec) => Effect.map(read(assets, spec.name), (bytes): WorkerModule => ({ ...spec, bytes }))),
    ],
    { concurrency: "unbounded" },
  );
  return {
    mainModule,
    modules,
    compatibilityDate: manifest.compatibilityDate,
    compatibilityFlags: manifest.compatibilityFlags,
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
