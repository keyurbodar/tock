// Ported from t3code:packages/shared/src/composerContextReferences.ts (declarations Kiko reaches; bodies verbatim).
export const ATTACHMENT_ONLY_BOOTSTRAP_PROMPT =
  "[User attached one or more files without additional text. Respond using the conversation context and the attached files.]";

/** Claude's ultrathink effort sends the prompt as `Ultrathink:\n<prompt>`. */
export function isAttachmentOnlyBootstrapPrompt(text: string): boolean {
  return text.replace(/^Ultrathink:\s*/i, "") === ATTACHMENT_ONLY_BOOTSTRAP_PROMPT;
}

const CONTEXT_ENVELOPE_TAG = "t3_context";
const CONTEXT_ENTRY_TAG = "context";

function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

const ENVELOPE_CLOSE = `</${CONTEXT_ENVELOPE_TAG}>`;
const PROVIDER_MARKER = /\[([A-Z][^[\]:;\n]*): ([^[\];\n]*); ref=([^[\]\s]+)\]/g;
const MARKER_ENVELOPE_PREFIX = `\n\n<${CONTEXT_ENVELOPE_TAG} version="1">\n<${CONTEXT_ENTRY_TAG} kind="`;

/**
 * Readable form of a single-reference `projectComposerContextForProvider` output, as question
 * answers store it. Only an envelope right after its own marker is removed; typed XML stays.
 */
export function composerContextProviderTextForDisplay(text: string): string {
  let result = "";
  let cursor = 0;
  for (const match of text.matchAll(PROVIDER_MARKER)) {
    if (match.index < cursor) continue;
    const markerEnd = match.index + match[0].length;
    if (!text.startsWith(MARKER_ENVELOPE_PREFIX, markerEnd)) continue;
    const kindEnd = text.indexOf('"', markerEnd + MARKER_ENVELOPE_PREFIX.length);
    if (kindEnd === -1 || !text.startsWith(` id="${escapeAttribute(match[3]!)}"`, kindEnd + 1)) {
      continue;
    }
    const close = text.indexOf(ENVELOPE_CLOSE, kindEnd);
    if (close === -1) continue;
    result += `${text.slice(cursor, match.index)}[${match[1]}: ${match[2]}]`;
    cursor = close + ENVELOPE_CLOSE.length;
  }
  return result + text.slice(cursor);
}
