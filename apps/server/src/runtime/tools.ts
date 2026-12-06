import { defineExtension, type Extension } from "@earendil-works/pi-durable";
import { transientRetries } from "./resilience.js";
import { createAutomationTools } from "./tools/automation.js";
import { createCoreTools } from "./tools/core.js";
import { createFileTools } from "./tools/files.js";
import {
  OwnerAnswer,
  type HistoryExcerpt,
  type OwnerAsk,
  type TockToolsDeps,
} from "./tools/helpers.js";
import { createPromptSections, createRuntimeHooks } from "./tools/prompts.js";
import { createUiTools } from "./tools/ui.js";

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
