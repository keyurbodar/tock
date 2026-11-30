import { limits } from "~/lib/limits"
import { createEffect, createMemo, createSignal, onCleanup, untrack } from "solid-js"
import { tokens } from "@tock/tokens"

interface Progress {
  count: number
}

/** Live replies change their key when the run commits them, so progress is remembered by the text's opening, for at most limit.stream-kept replies. */
const remembered = new Map<string, Progress>()
function remember(key: string, progress: Progress) {
  remembered.delete(key)
  remembered.set(key, progress)
  for (const oldest of remembered.keys()) {
    if (remembered.size <= limits["stream-kept"]) break
    remembered.delete(oldest)
  }
}
const keyOf = (text: string) => text.slice(0, limits["stream-key"])

/**
 * Streamed text, revealed in word groups. Only revealed words are laid out (live.tsx appends each group as one span that
 * fades in, opacity only), and the bubble's height glides to each new line (fit), so arriving text never jumps a line.
 * Words land at Synara's adaptive pace (see tick), each commit a group that blurs in (motion.css tds-word); the newest
 * group dimmed and settling, never a typewriter and never a whole chunk. The pace adapts to the backlog and the
 * remainder drains fast once the stream ends. When the backlog passes stream-burst words (a long reply arriving in
 * bulk), everything but the last few words lands at once and only that tail fades in, so big outputs never crawl.
 * Text that was already finished when it mounted shows at once.
 */
export function createReveal(text: () => string, live: () => boolean) {
  const initial = untrack(text)
  const saved = remembered.get(keyOf(initial))
  const progress: Progress = saved ?? { count: untrack(live) ? 0 : Number.POSITIVE_INFINITY }
  const [count, setCount] = createSignal(progress.count)
  // Word ends, recomputed only when the text changes (not on every reveal step).
  const ends = createMemo(() => Array.from(text().matchAll(/\S+/g), (match) => match.index + match[0].length))
  let frame = 0
  let last = 0
  const S = tokens.motion.stream

  /**
   * Time-based, adaptive reveal on animation frames. The pace is a floor rate (words a second) or whatever drains the
   * backlog within `drain` ms, whichever is faster, so a slow model reads as steady typing and a fast or huge reply
   * catches up within a fraction of a second instead of crawling. A backlog past `stream-burst` words lands at once
   * except a short tail that still fades. Words are always whole; nothing ever streams character by character.
   */
  // Synara's reveal (useSmoothStreamedText): a float position that drains the backlog over drain ms, its speed low-pass
  // filtered (lerp) so bursts from the network never read as lurches, committed at most every emit ms (each commit is one
  // span that blurs in), whole words only, and the last words of a burst never held back.
  let pos = progress.count
  let velocity = 0
  let lastEmit = 0
  const tick = (now: number) => {
    frame = 0
    const dt = last ? Math.min(now - last, 50) / 1000 : 0
    last = now
    const all = ends()
    const target = all.length
    if (!Number.isFinite(pos) || pos > target) pos = Math.min(progress.count, target)

    const backlog = target - pos
    if (backlog <= 0) {
      velocity = 0
      if (!live()) {
        remembered.delete(keyOf(text()))
        last = 0
        return
      }
      frame = requestAnimationFrame(tick)
      return
    }
    if (backlog > limits["stream-burst"]) pos = target - limits["stream-tail"]
    const want = Math.min(S["max-words-per-second"], Math.max(S["words-per-second"], (backlog * 1000) / (live() ? S.drain : S["drain-end"])))
    velocity += (want - velocity) * S.lerp
    pos = Math.min(target, pos + velocity * dt)
    if (target - pos < 0.001) pos = target
    const next = Math.floor(pos)
    const shown = Math.min(progress.count, target)
    if (next > shown && (next >= target || lastEmit === 0 || now - lastEmit >= S.emit)) {
      lastEmit = now
      progress.count = next
      remember(keyOf(text()), progress)
      setCount(next)
    }
    frame = requestAnimationFrame(tick)
  }
  const start = () => {
    if (!frame && progress.count !== Number.POSITIVE_INFINITY) frame = requestAnimationFrame(tick)
  }
  start()
  // New text after the reveal caught up and parked: wake it.
  createEffect(ends, () => start())
  onCleanup(() => {
    cancelAnimationFrame(frame)
    if (!untrack(live)) remembered.delete(keyOf(untrack(text)))
  })

  return {
    /** How many words are revealed so far (Infinity once a finished reply mounts). */
    shown: count,
    revealing: () => count() !== Number.POSITIVE_INFINITY && Math.min(count(), ends().length) < ends().length,
  }
}

export type Reveal = ReturnType<typeof createReveal>
