import { defineExtension, type Extension } from "@earendil-works/pi-durable";
import { transientRetries } from "../resilience.js";
import { createAutomationTools } from "./automation.js";
import { createCoreTools } from "./core.js";
import { createFileTools } from "./files.js";
import {
  OwnerAnswer,
  type HistoryExcerpt,
  type OwnerAsk,
  type TockToolsDeps,
} from "./helpers.js";
import { createPromptSections, createRuntimeHooks } from "./prompts.js";
import { createUiTools } from "./ui.js";

export { OwnerAnswer, type HistoryExcerpt, type OwnerAsk, type TockToolsDeps };

export function createTockExtension(deps: TockToolsDeps): Extension {
  return defineExtension({
    name: "tock.core",
    tools: [
      ...createCoreTools(deps),
      ...createFileTools(deps),
      ...createUiTools(deps),
      ...createAutomationTools(deps),
    ],
    sections: createPromptSections(deps),
    hooks: [...createRuntimeHooks(deps), transientRetries],
  });
}
