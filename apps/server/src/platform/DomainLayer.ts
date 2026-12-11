import * as Layer from "effect/Layer";
import * as Followups from "../automation/Followups.js";
import * as Pipelines from "../automation/Pipelines.js";
import * as Push from "../automation/Push.js";
import * as Routines from "../automation/Routines.js";
import * as Webhooks from "../automation/Webhooks.js";
import * as Plugins from "../mcp/Plugins.js";
import * as McpOAuth from "../mcp/McpOAuth.js";
import * as Skills from "../memory/Skills.js";
import * as Reports from "../memory/Reports.js";
import * as Notes from "../memory/Notes.js";
import * as Steps from "../runtime/Steps.js";
import * as ChatLog from "../runtime/ChatLog.js";
import * as Threads from "../channels/Threads.js";
import * as Mcp from "../mcp/Mcp.js";
import * as Embeddings from "../memory/Embeddings.js";
import * as Memory from "../memory/Memory.js";
import * as Guards from "../runtime/Guards.js";
import * as Deliverables from "../storage/Deliverables.js";
import * as Schema from "../storage/Schema.js";
import * as Settings from "../storage/Settings.js";
import * as Surfaces from "../storage/Surfaces.js";
import * as Tasks from "../storage/Tasks.js";
import * as Vault from "../storage/Vault.js";
import * as Visuals from "../storage/Visuals.js";

/** Services that need only the platform. */
const Base = Layer.mergeAll(
  Settings.layer,
  Tasks.layer,
  Deliverables.layer,
  Surfaces.layer,
  Visuals.layer,
  Vault.layer,
  Guards.layer,
  Threads.layer,
  ChatLog.layer,
  Steps.layer,
  Notes.layer,
  Reports.layer,
  McpOAuth.layer,
);

/** Services built on the base tier. */
const Features = Layer.mergeAll(
  Mcp.layer,
  Embeddings.layer,
  Skills.layer,
  Followups.layer,
  Pipelines.layer,
  Push.layer,
  Webhooks.layer,
);

/** Services built on the feature tier. */
const Composite = Layer.mergeAll(Memory.layer, Plugins.layer, Routines.layer);

/** Every domain service, built lazily per Durable Object. Requires only the platform services; the schema is ensured first. */
export const DomainLayer = Composite.pipe(
  Layer.provideMerge(Features),
  Layer.provideMerge(Base),
  Layer.provide(Schema.layer),
);
