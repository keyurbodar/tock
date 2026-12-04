/**
 * t3code's citation pulse (t3code:apps/web/src/components/chat/AssistantCitationSource.tsx): the cited words' highlight
 * (::highlight(t3-assistant-citation), whose strength is --assistant-citation-highlight-opacity) pulses twice, holds
 * and fades on the source response. Keyframes verbatim; the timings are Linear's speeds.
 */
import { ease, speed } from "~/lib/motion"

const CITATION_HIGHLIGHT_OPACITY = "--assistant-citation-highlight-opacity"
const CITATION_HIGHLIGHT_PEAK = 0.45

export function citationPulse(root: HTMLElement, reducedMotion: boolean): Animation {
  const CITATION_PULSE_DURATION_MS = speed("slowTransition")
  const CITATION_HIGHLIGHT_HOLD_MS = speed("slowTransition") * 4
  const CITATION_HIGHLIGHT_FADE_MS = speed("slowTransition")
  const CITATION_HIGHLIGHT_TOTAL_MS = 1.5 * CITATION_PULSE_DURATION_MS + CITATION_HIGHLIGHT_HOLD_MS + CITATION_HIGHLIGHT_FADE_MS
  const at = (milliseconds: number) => milliseconds / CITATION_HIGHLIGHT_TOTAL_MS
  const holdEnd = at(CITATION_HIGHLIGHT_TOTAL_MS - CITATION_HIGHLIGHT_FADE_MS)
  const pulse = root.animate(
    reducedMotion
      ? [
          { offset: 0, [CITATION_HIGHLIGHT_OPACITY]: CITATION_HIGHLIGHT_PEAK },
          { offset: holdEnd, [CITATION_HIGHLIGHT_OPACITY]: CITATION_HIGHLIGHT_PEAK },
          { offset: 1, [CITATION_HIGHLIGHT_OPACITY]: 0 },
        ]
      : [
          { offset: 0, [CITATION_HIGHLIGHT_OPACITY]: 0 },
          { offset: at(CITATION_PULSE_DURATION_MS * 0.5), [CITATION_HIGHLIGHT_OPACITY]: CITATION_HIGHLIGHT_PEAK },
          { offset: at(CITATION_PULSE_DURATION_MS), [CITATION_HIGHLIGHT_OPACITY]: 0 },
          { offset: at(CITATION_PULSE_DURATION_MS * 1.5), [CITATION_HIGHLIGHT_OPACITY]: CITATION_HIGHLIGHT_PEAK },
          { offset: holdEnd, [CITATION_HIGHLIGHT_OPACITY]: CITATION_HIGHLIGHT_PEAK },
          { offset: 1, [CITATION_HIGHLIGHT_OPACITY]: 0 },
        ],
    { duration: CITATION_HIGHLIGHT_TOTAL_MS, easing: ease("in-out-quad") },
  )
  pulse.id = "t3-assistant-citation-pulse"
  return pulse
}
