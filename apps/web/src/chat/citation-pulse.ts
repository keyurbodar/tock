/**
 * t3code's citation pulse (t3code:apps/web/src/components/chat/AssistantCitationSource.tsx): the cited words' highlight
 * (::highlight(t3-assistant-citation), whose strength is --assistant-citation-highlight-opacity) pulses twice, holds
 * and fades on the source response. Timings and keyframes verbatim.
 */
const CITATION_PULSE_DURATION_MS = 650
const CITATION_HIGHLIGHT_HOLD_MS = 1575
const CITATION_HIGHLIGHT_FADE_MS = 450
const CITATION_HIGHLIGHT_TOTAL_MS = 1.5 * CITATION_PULSE_DURATION_MS + CITATION_HIGHLIGHT_HOLD_MS + CITATION_HIGHLIGHT_FADE_MS
const CITATION_HIGHLIGHT_OPACITY = "--assistant-citation-highlight-opacity"
const CITATION_HIGHLIGHT_PEAK = 0.45

export function citationPulse(root: HTMLElement, reducedMotion: boolean): Animation {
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
    { duration: CITATION_HIGHLIGHT_TOTAL_MS, easing: "ease-in-out" },
  )
  pulse.id = "t3-assistant-citation-pulse"
  return pulse
}
