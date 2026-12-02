// Ported from t3code:apps/web/src/lib/sideChatPane.ts (isInSideChatPane), verbatim. Tock has no side chat pane, so this
// is false everywhere today; it keeps the viewport's key routing t3code's.
/** Whether an event started in the side chat pane (`data-side-chat-pane`), which the main chat ignores. */
export function isInSideChatPane(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("[data-side-chat-pane]") !== null;
}
