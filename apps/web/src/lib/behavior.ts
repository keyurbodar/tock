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
  /** t3code hooks/useAttachmentUploadProgress.ts: an upload shows its percentage only once it has run this long. */
  uploadProgressShowMs: 150,
  filesStaleMs: 30000,
  /** t3code state/queries.ts THREAD_SEARCH_DEBOUNCE_MS: how long typing rests before the palette asks the server. */
  searchDebounceMs: 120,
  submenuRestMs: 75,
  /** How long the working chip's orb, label and timer take to morph into the step chip. */
  workingMorphMs: 650,
  /** A touch long-press that opens a row's menu. */
  holdMs: 480,
  /** Two taps within this make a double tap (the lightbox's zoom on touch). */
  doubleTapMs: 300,
  /** The scroll-to-end glide: within snapPx (or spanRatio of the viewport) it glides; past farRatio viewports it jumps first. */
  glide: { snapPx: 260, spanRatio: 0.35, farRatio: 1.6 },
  /**
   * Streamed text reveals whole words at a steady rate: at least minCps characters a second, fast enough to stay within
   * lagMs of what the model has sent, and eased toward that rate over smoothMs so a burst of tokens spreads out.
   */
  reveal: { minCps: 90, lagMs: 280, smoothMs: 160 },
  narrowPx: 720,
  centrePx: 380,
  fold: { clamp: 320, fade: 72, more: 22 },
  columnBottomPx: 112,
  lightboxDocPx: 760,
  submenuOffsetPx: 4,
  composer: { height: 41, max: 224, header: 52, sheetTop: 12, menuOffset: 4, draftSaveMs: 250, noteMs: 5000, noteErrorMs: 7000, strokeCrisp: 1.3333 },
  lightbox: { w: 1080, h: 700, min: 160, pixelated: 64, nav: 40, navX: 28, revealMs: 220 },
  peek: { restMs: 600, leaveMs: 160, coolMs: 450 },
  linger: { undo: 6000, delete: 10000 },
} as const
