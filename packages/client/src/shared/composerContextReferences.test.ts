import { describe, expect, it } from "vitest";

import {
  ATTACHMENT_ONLY_BOOTSTRAP_PROMPT,
  composerContextProviderTextForDisplay,
  isAttachmentOnlyBootstrapPrompt,
} from "./composerContextReferences";

describe("isAttachmentOnlyBootstrapPrompt", () => {
  it("recognises the files-only prompt, with or without Claude's ultrathink prefix", () => {
    expect(isAttachmentOnlyBootstrapPrompt(ATTACHMENT_ONLY_BOOTSTRAP_PROMPT)).toBe(true);
    expect(isAttachmentOnlyBootstrapPrompt(`Ultrathink:\n${ATTACHMENT_ONLY_BOOTSTRAP_PROMPT}`)).toBe(true);
    expect(isAttachmentOnlyBootstrapPrompt("Summarise the attached report")).toBe(false);
  });
});

describe("composerContextProviderTextForDisplay", () => {
  function sentWithContext(label: string, ref: string, escapedRef: string): string {
    return `[${label}; ref=${ref}]\n\n<t3_context version="1">\n<context kind="file" id="${escapedRef}">\nbody\n</context>\n</t3_context>`;
  }

  it("shows a reference as its marker and drops the context envelope sent to the provider", () => {
    const text = `Compare ${sentWithContext("File: notes.md", "f1", "f1")} with the spec`;

    expect(composerContextProviderTextForDisplay(text)).toBe("Compare [File: notes.md] with the spec");
  });

  it("matches the envelope of a reference whose id needs XML escaping", () => {
    const text = sentWithContext("File: a&b.md", 'ref&"<x>', "ref&amp;&quot;&lt;x&gt;");

    expect(composerContextProviderTextForDisplay(text)).toBe("[File: a&b.md]");
  });

  it("keeps text whose envelope belongs to another reference", () => {
    const text = sentWithContext("File: notes.md", "f1", "f2");

    expect(composerContextProviderTextForDisplay(text)).toBe(text);
  });
});
