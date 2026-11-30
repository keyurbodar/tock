/**
 * Tock motion library. Every animated surface in apps/web goes through these primitives; see README.md for recipes.
 *
 * Morph      growFrom / shrinkInto / installGrow + sources   container → container shared element, interruptible
 * Flip       watchLayout, flip                               layout morph when items come, go or reflow
 * Presence   enter.*, exit.*, collapse, expandTo, animate     enter/exit presets, reduced-motion aware
 * Glide      installFluidHover + lanes                       one highlight that glides between items
 * Gesture    scrub, swipe model (lockAxis, swipeDecision, inertiaTail), rubber           drag / wheel scrubbing with rubber band + velocity commit
 * Measure    measure                                         batched layout reads then writes in one rAF (JS placement, no forced reflow)
 * Spring     spring, springEasing                            presets from tokens.motion.spring
 * Drive      drive, recede                                   one velocity-keeping 0..1 progress (--p), retargetable; recede one element by it
 * Backdrop   backdrop, backdropTo                            dim / scale / blur behind an expanded surface (on/off or by progress)
 * Text/Icon  TextMorph (roll|morph|calm|swap), MorphIcon     text, number and glyph morphs
 * Edge       edgeFade, installEdgeFade                      scroll-edge mask fade, only where content continues past an edge
 * Skeleton   Skeleton                                        skullet placeholder drawn from a sample through the real components, revealed in place
 * Instant    installKeyboardInstant, keyboardInitiated       shortcut keys (⌘/Ctrl/Alt, Esc, keys outside text) never animate what they trigger
 * Resize     beginResize, installLiveResize, resizing        a live resize (pane edge, window) holds html[data-resizing]: nothing animates, layout follows 1:1
 * Scrollbar  installScrollbar                                one thin overlay thumb on the box you scroll or hover; native bars hidden
 * Tooltip    installTooltips + data-tip                       names icon-only controls: delayed on hover, instant on focus and between neighbours
 * Material   raise                                           shade classes (tds-raise-1/2/3) beside tds-over / tds-glass
 */
export * from "./core"
export { backdrop, backdropTo, growFrom, installGrow, shrinkInto, sources } from "./grow"
export { morphFrom, morphInto } from "./morph"
export { watchLayout } from "./flip"
export { scrub, type ScrubOptions } from "./gesture"
export { lockAxis } from "./swipe"
export { afterOpen, bounceEdge, fadeOutPicture, flipFrom, growFromCard, shrinkToCard, slidePictures, veilIn, veilOut } from "./lightbox"
export { blurAway, dropBack, fadeAway, flyTo, glideFrom, peekSwap, riseIn, settleIn, shake, shrinkAway, stopMotion } from "./presets"
export { drive, recede, type Track } from "./drive"
export { edgeFade, installEdgeFade, type EdgeAxis } from "./edge"
export { Skeleton } from "./skeleton"
export { installTooltips } from "./tooltip"
export { installAnimationSync } from "./sync"
export { installScrollbar } from "./scrollbar"
export { beginResize, installLiveResize, resizing } from "./resize"
export { fit, type Fit } from "./fit"
export { inputInitiated, installKeyboardInstant, keyboardInitiated } from "./instant"
export { TextMorph, type TextMode } from "./text-morph"
export { citationPulse } from "./citation"

export const raise = { 1: "tds-raise-1", 2: "tds-raise-2", 3: "tds-raise-3", glass: "tds-raise-glass", hover: "tds-shade" } as const
