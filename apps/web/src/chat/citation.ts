import type { AssistantCitation } from "@tock/client/contracts/assistantCitations"
import { findAssistantCitationSourceAnchor, resolveAssistantCitationRange, type AssistantCitationSourceAnchor } from "@tock/client/lib/assistantTextSelection"
import { toast } from "~/components/ui/toast"
import { citationPulse } from "./citation-pulse"

/** Tock's one environment: citations name it so t3code's three-part address (environment, thread, message) holds. */
export const CITATION_ENVIRONMENT = "tock"

// t3code:apps/web/src/components/chat/AssistantCitationSource.tsx's highlight name, verbatim.
const COMMENT_HIGHLIGHT_NAME = "t3-assistant-citation-comment"

// t3code:apps/web/src/components/chat/AssistantCitationSource.tsx, verbatim: the cited passage stays tinted while its
// comment is edited, and the editor learns when the passage is gone.
export function observeAssistantCitationCommentSource({
  anchor,
  citation,
  onUnavailable,
}: {
  anchor: AssistantCitationSourceAnchor;
  citation: AssistantCitation;
  onUnavailable: () => void;
}): () => void {
  const { source, range, viewport } = anchor;
  const registry = typeof CSS !== "undefined" ? CSS.highlights : undefined;
  let highlight: Highlight | null = null;
  let stopped = false;
  const observer = new MutationObserver((records) => {
    if (stopped) return;
    const sourceChanged = records.some((record) => source.contains(record.target));
    validate(sourceChanged);
  });
  const dispose = () => {
    if (stopped) return;
    stopped = true;
    observer.disconnect();
    if (!highlight) return;
    highlight.delete(range);
    if (highlight.size === 0 && registry?.get(COMMENT_HIGHLIGHT_NAME) === highlight) {
      registry.delete(COMMENT_HIGHLIGHT_NAME);
    }
  };
  const unavailable = () => {
    if (stopped) return;
    dispose();
    onUnavailable();
  };
  const validate = (sourceChanged: boolean): boolean => {
    if (!source.isConnected || !viewport.contains(source)) {
      unavailable();
      return false;
    }
    if (
      sourceChanged ||
      range.collapsed ||
      !source.contains(range.startContainer) ||
      !source.contains(range.endContainer)
    ) {
      const repaired = resolveAssistantCitationRange(source, citation);
      if (!repaired) {
        unavailable();
        return false;
      }
      range.setStart(repaired.startContainer, repaired.startOffset);
      range.setEnd(repaired.endContainer, repaired.endOffset);
    }
    return true;
  };

  if (!validate(false)) return dispose;
  if (typeof Highlight !== "undefined" && registry) {
    const existing = registry.get(COMMENT_HIGHLIGHT_NAME);
    highlight = existing ?? new Highlight();
    highlight.add(range);
    if (!existing) registry.set(COMMENT_HIGHLIGHT_NAME, highlight);
  }
  observer.observe(viewport, { childList: true, subtree: true, characterData: true });
  return dispose;
}

/**
 * t3code's citation navigation (AssistantCitationSource observeAssistantCitationSource), for Tock's transcript: the whole
 * chat is loaded, so the source is found in the DOM (the transcript scrolls an unmounted source into its list first), scrolled to 120px under
 * the top and pulsed with t3code's highlight keyframes. t3code's virtual-list bookkeeping has no counterpart here.
 */
export async function openCitation(citation: AssistantCitation) {
  let anchor = findAssistantCitationSourceAnchor(document, citation)
  let source = [...document.querySelectorAll<HTMLElement>("[data-assistant-citation-source]")].find((element) => element.dataset.assistantCitationSource === citation.messageId && element.dataset.assistantCitationThread === citation.threadId)
  if (!source) {
    dispatchEvent(new CustomEvent("tock:transcript-reveal", { detail: { ref: citation.messageId } }))
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    anchor = findAssistantCitationSourceAnchor(document, citation)
    source = [...document.querySelectorAll<HTMLElement>("[data-assistant-citation-source]")].find((element) => element.dataset.assistantCitationSource === citation.messageId && element.dataset.assistantCitationThread === citation.threadId)
  }
  const scrollNode = source?.closest<HTMLElement>("[data-assistant-citation-viewport]")
  if (!source || !scrollNode) {
    toast.warning("The cited response is unavailable", { description: "It may have been removed. The selected text is still saved in your citation." })
    return
  }
  const root = source
  const range = anchor?.range ?? resolveAssistantCitationRange(root, citation)
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches
  const rect = (range ?? root).getBoundingClientRect()
  const scrollRect = scrollNode.getBoundingClientRect()
  const offset = Math.max(0, Math.min(scrollNode.scrollHeight - scrollNode.clientHeight, scrollNode.scrollTop + rect.top - scrollRect.top - Math.min(120, scrollNode.clientHeight / 3)))
  const highlight = () => {
    const active = document.activeElement
    if (!(active instanceof HTMLElement) || !(active.isContentEditable || active.matches("input, textarea, select"))) root.focus({ preventScroll: true })
    if (!range) {
      toast.warning("The quoted text has changed", { description: "Showing the source response. The saved quote is unchanged." })
      return
    }
    if (typeof Highlight === "undefined" || !CSS.highlights) return
    const highlighted = new Highlight(range)
    CSS.highlights.set("t3-assistant-citation", highlighted)
    root.dataset.citationHighlighted = "true"
    const pulse = citationPulse(root, reducedMotion)
    const finish = () => {
      if (CSS.highlights.get("t3-assistant-citation") === highlighted) CSS.highlights.delete("t3-assistant-citation")
      delete root.dataset.citationHighlighted
    }
    void pulse.finished.then(finish, finish)
  }
  if (Math.abs(offset - scrollNode.scrollTop) <= 1) return highlight()
  scrollNode.addEventListener("scrollend", highlight, { once: true })
  scrollNode.scrollTo({ top: offset, behavior: reducedMotion ? "instant" : "smooth" })
}
