// Match the titlebar fade inset so draft promotion preserves the first row's position.
export const CHAT_TIMELINE_ANCHOR_OFFSET = 24;

export function resolveDisclosureRevealScrollDelta({
  rowTop,
  rowBottom,
  viewportTop,
  viewportBottom,
  composerOverlayHeight,
  anchorOffset,
}: {
  readonly rowTop: number;
  readonly rowBottom: number;
  readonly viewportTop: number;
  readonly viewportBottom: number;
  readonly composerOverlayHeight: number;
  readonly anchorOffset: number;
}): number {
  const hiddenBelow = rowBottom - (viewportBottom - composerOverlayHeight);
  if (!(hiddenBelow > 0)) return 0;
  const roomAbove = rowTop - (viewportTop + anchorOffset);
  return Math.max(0, Math.min(hiddenBelow, roomAbove));
}
