import * as Layer from "effect/Layer";
import * as Tasks from "../storage/Tasks.js";
import * as Schema from "../storage/Schema.js";
import * as Settings from "../storage/Settings.js";

/** Every domain service, built lazily per Durable Object. Requires only the platform services; the schema is ensured first. */
export const DomainLayer = Layer.mergeAll(Settings.layer, Tasks.layer).pipe(
  Layer.provide(Schema.layer),
);
