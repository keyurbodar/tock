// t3code:apps/web/src/lib/preserveReadingPosition.ts, verbatim but for observeResize: t3code's shared observer flushes
// React before paint; Solid has nothing to flush, so a plain ResizeObserver delivers the same callback. Its
// preserveReadingPosition.browser.test.ts drives a real browser (vitest browser mode), which @tock/client's node test run
// does not have. One more deviation: a scroll captures the reading line once per frame, not once per scroll event, so a
// wheel burst pays one caret lookup per frame (Keyur asked for smoother wheel scrolling, Dec 2).
const observeResize = (element: Element, callback: () => void) => {
  const observer = new ResizeObserver(callback);
  observer.observe(element);
  return () => observer.disconnect();
};

/** Native anchoring keeps a paragraph's start fixed, losing the visible line in a long paragraph. */
export function preserveReadingPosition(
  scroller: HTMLElement,
  enabled: () => boolean = () => true,
): (() => void) & { readonly settle: () => void } {
  // Seeded by the observer's first report or an earlier scroll, never read here: that would force
  // a layout mid-commit. A resize before either is not corrected.
  let width: number | null = null;
  let anchor: { range: Range; top: number } | null = null;
  let frame: number | null = null;
  let scrollFrame: number | null = null;
  // Tock deviation: virtua re-measures rows in its own observer, after this one and after the next frame, so a width
  // change keeps restoring the same line while rows settle (LegendList measures before paint, so t3code needs no window).
  let settleUntil = 0;
  const captureOnScroll = () => {
    scrollFrame ??= requestAnimationFrame(() => {
      scrollFrame = null;
      capture();
    });
  };

  const capture = () => {
    width ??= scroller.clientWidth;
    if (frame !== null || scroller.clientWidth !== width || performance.now() < settleUntil) return;
    anchor = null;
    if (!enabled() || scroller.scrollTop === 0) return;
    const box = scroller.getBoundingClientRect();
    const selection =
      scroller.isContentEditable && document.activeElement === scroller
        ? document.getSelection()
        : null;
    if (selection?.isCollapsed && selection.rangeCount > 0) {
      const range = selection.getRangeAt(0).cloneRange();
      const rect = range.getBoundingClientRect();
      if (
        scroller.contains(range.startContainer) &&
        rect.top >= box.top &&
        rect.bottom <= box.bottom
      ) {
        anchor = { range, top: rect.top - box.top };
        return;
      }
    }
    // A point near the top captures text rather than the paragraph's bounding box.
    const x = box.left + box.width / 2;
    // The first point can land in paragraph spacing. Look only within the first few lines.
    for (let inset = Math.min(24, box.height / 2); inset < Math.min(64, box.height); inset += 8) {
      const y = box.top + inset;
      const position = document.caretPositionFromPoint?.(x, y);
      const range = document.createRange();
      if (position) {
        range.setStart(position.offsetNode, position.offset);
      } else {
        const fallback = document.caretRangeFromPoint?.(x, y);
        if (!fallback) continue;
        range.setStart(fallback.startContainer, fallback.startOffset);
      }
      range.collapse(true);
      if (
        !scroller.contains(range.startContainer) ||
        range.startContainer.nodeType !== Node.TEXT_NODE
      )
        continue;
      const top = range.getBoundingClientRect().top - box.top;
      if (top >= 0 && top < scroller.clientHeight) {
        anchor = { range, top };
        break;
      }
    }
  };
  const restore = () => {
    if (
      !enabled() ||
      !anchor ||
      anchor.range.startContainer.nodeType !== Node.TEXT_NODE ||
      !scroller.contains(anchor.range.startContainer)
    )
      return;
    const delta =
      anchor.range.getBoundingClientRect().top - scroller.getBoundingClientRect().top - anchor.top;
    if (Math.abs(delta) > 0.5) scroller.scrollTop += delta;
  };
  const stop = observeResize(scroller, () => {
    const nextWidth = scroller.clientWidth;
    if (width === null) width = nextWidth;
    if (nextWidth === width) {
      capture();
      return;
    }
    width = nextWidth;
    settleUntil = performance.now() + 500;
    restore();
    if (frame !== null) cancelAnimationFrame(frame);
    // Virtualized rows can finish measuring in the next frame. Keep the same text anchor then.
    frame = requestAnimationFrame(() => {
      restore();
      frame = null;
    });
  });
  scroller.addEventListener("scroll", captureOnScroll, { passive: true });
  scroller.addEventListener("input", capture);
  const captureSelection = () => {
    if (document.activeElement === scroller) capture();
  };
  if (scroller.isContentEditable) document.addEventListener("selectionchange", captureSelection);
  const interrupt = () => {
    if (frame !== null) cancelAnimationFrame(frame);
    anchor = null;
    settleUntil = 0;
    // Scrolling wins over a pending resize correction; the next frame captures the reader's new place.
    frame = requestAnimationFrame(() => {
      frame = null;
      width = scroller.clientWidth;
      capture();
    });
  };
  scroller.addEventListener("wheel", interrupt, { passive: true });
  scroller.addEventListener("touchmove", interrupt, { passive: true });
  const dispose = () => {
    stop();
    if (frame !== null) cancelAnimationFrame(frame);
    scroller.removeEventListener("scroll", captureOnScroll);
    if (scrollFrame !== null) cancelAnimationFrame(scrollFrame);
    scroller.removeEventListener("input", capture);
    document.removeEventListener("selectionchange", captureSelection);
    scroller.removeEventListener("wheel", interrupt);
    scroller.removeEventListener("touchmove", interrupt);
  };
  /** Rows below the anchor finished measuring: put the reading line back while a width change is still settling. */
  const settle = () => {
    if (performance.now() >= settleUntil) return;
    restore();
  };
  return Object.assign(dispose, { settle });
}
