/** Interaction timings and layout thresholds the app's logic reads (undo windows, peek delays, breakpoints). Moved out of
 * the old token package: they are behaviour, not theme. */
export const behavior = {
  sidebar: { step: 8, bigStep: 40 },
  skeletonRows: 8,
  /** How long an acknowledgement stays up (a copied line, a row's check): one window, not three. */
  ackMs: 1400,
  reconnectGraceMs: 2000,
  backOnlineMs: 1920,
  askUndoMs: 4000,
  codeCache: 200,
  ackSettleMs: 650,
  readMinMs: 900,
  filesStaleMs: 30000,
  /** t3code state/queries.ts THREAD_SEARCH_DEBOUNCE_MS: how long typing rests before the palette asks the server. */
  searchDebounceMs: 120,
  submenuRestMs: 100,
  narrowPx: 720,
  fileTilePx: 40,
  centrePx: 380,
  fold: { clamp: 320, fade: 72, more: 22 },
  columnBottomPx: 112,
  lightboxDocPx: 760,
  submenuOffsetPx: 4,
  composer: { height: 41, max: 140, attachTray: 132, header: 52, sheetTop: 12, hoverCard: 280, menuOffset: 4, dragSlop: 6, cardGap: 8, draftSaveMs: 250, noteMs: 5000, noteErrorMs: 7000, previewOpenMs: 450, strokeCrisp: 1.3333 },
  lightbox: { w: 1080, h: 700, min: 160, pixelated: 64, nav: 40, navX: 28 },
  peek: { restMs: 600, swapMs: 80, leaveMs: 160, coolMs: 450 },
  linger: { undo: 6000, delete: 10000 },
} as const
