import type { Options } from "react-markdown"

export type Pluggable = NonNullable<Options["rehypePlugins"]>[number]
import { useSyncExternalStore } from "react"

/** KaTeX (~450 KB before compression) loads the first time a message holds math, not with every chat. */
let katex: Pluggable | null = null
let loading: Promise<void> | null = null
const listeners = new Set<() => void>()

const MATH = /\$\$|\\\(|\\\[|\$[^\s$][^$\n]*\$/

function loadKatex(): void {
  loading ??= Promise.all([import("rehype-katex"), import("katex/dist/katex.min.css")]).then(
    ([module]) => {
      katex = [module.default, { strict: false, throwOnError: false }]
      for (const listener of listeners) listener()
    },
    () => {
      loading = null
    },
  )
}

const currentKatex = () => katex

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The rehype-katex plugin once loaded; asks for it when `content` contains math. Until then math shows as TeX source. */
export function useKatexPlugin(content: string): Pluggable | null {
  const plugin = useSyncExternalStore(subscribe, currentKatex, currentKatex)
  if (plugin === null && MATH.test(content)) loadKatex()
  return plugin
}
