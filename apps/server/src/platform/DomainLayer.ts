import * as Layer from "effect/Layer";
import * as Threads from "../channels/Threads.js";
import * as Guards from "../runtime/Guards.js";
import * as Vault from "../storage/Vault.js";
import * as Visuals from "../storage/Visuals.js";
import * as Surfaces from "../storage/Surfaces.js";
import * as Deliverables from "../storage/Deliverables.js";
import * as Tasks from "../storage/Tasks.js";
import * as Schema from "../storage/Schema.js";
import * as Settings from "../storage/Settings.js";

/** Every domain service, built lazily per Durable Object. Requires only the platform services; the schema is ensured first. */
export const DomainLayer = Layer.mergeAll(
  Settings.layer,
  Tasks.layer,
  Deliverables.layer,
  Surfaces.layer,
  Visuals.layer,
  Vault.layer,
  Guards.layer,
  Threads.layer,
).pipe(Layer.provide(Schema.layer));
