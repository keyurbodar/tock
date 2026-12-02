import { parseAssistantCitationHref } from "@tock/client/shared/assistantCitations"
import { isWindowsDrivePathHref, parseMarkdownSandboxFileLink } from "@tock/client/shared/markdownLinks"

// Everything chat markdown needs only once there is a tree to draw, loaded as one chunk after the app starts
// (markdownRenderer.tsx): Words and its WASM, the sanitizer, property-information, the stream splitter and the URL filter.
export { wordsHast } from "@tock/client/timeline/markdown/wordsHast"
export { splitMarkdownBlocks } from "@tock/client/timeline/markdownStreamBlocks"
export { find, html, svg } from "property-information"
export { chatMarkdownClipboardPayload } from "@tock/client/timeline/markdown-clipboard"
export { GITHUB_ALERT_PRESENTATIONS, MarkdownAlert, MarkdownDetails, MarkdownTable } from "./markdownExtras"
export { MarkdownBlocks } from "./ChatMarkdownBody"
// The work log's item inspector highlights code with the same highlighter and colours (timeline.tsx SyntaxTokens).
export { highlightCode } from "~/chat/code"
export { SUGAR_HIGH } from "./MarkdownCodeBlock"
// The timeline minimap reads turns and previews them with Words (t3code timelineMinimapItems).
export { deriveTimelineMinimapItems, resolveTimelineMinimapPreview } from "@tock/client/timeline/timelineMinimapItems"
export { TimelineMinimap } from "./TimelineMinimap"
export { Virtualizer } from "virtua/solid"
export { forwardWheelToTimeline } from "./timelineMinimapWheel"

// t3code:apps/web/src/components/ChatMarkdown.tsx safeUrl and markdownUrlTransform, for the link kinds Tock renders.
const SAFE_PROTOCOL = /^(?:https?|ircs?|mailto|xmpp)$/i
function safeUrl(value: string): string {
  const colon = value.indexOf(":")
  const before = (character: string) => {
    const at = value.indexOf(character)
    return at !== -1 && colon > at
  }
  return colon === -1 || before("/") || before("?") || before("#") || SAFE_PROTOCOL.test(value.slice(0, colon)) ? value : ""
}

export function markdownUrlTransform(href: string) {
  if (parseAssistantCitationHref(href)) return href
  if (isWindowsDrivePathHref(href)) return href
  if (parseMarkdownSandboxFileLink(href)) return href
  return safeUrl(href)
}
