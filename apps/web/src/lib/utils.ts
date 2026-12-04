import { cx, type CxOptions } from "class-variance-authority"
import { extendTailwindMerge } from "tailwind-merge"

/** The theme names tailwind-merge groups, one list per tokens.css scale (lib/stylesheet.test.ts keeps them equal). */
export const themeScales = {
  text: ["3xs", "2xs", "xs", "ui", "sm", "base", "lg", "xl", "2xl", "3xl"],
  radius: ["2", "4", "6", "8", "12", "16", "24", "32", "rounded", "circle"],
  shadow: ["xs", "focus", "low", "medium", "high", "inset", "composer", "composer-dark"],
  ease: ["out-quint", "in-out-quad", "in-out-quart"],
  font: ["sans", "mono", "emoji"],
  "font-weight": ["normal", "body", "medium", "semibold", "bold"],
  tracking: [],
}

/**
 * t3code's cn() (t3code:apps/web/src/lib/utils.ts @f0a25747): class lists joined with cva's cx and conflicts resolved by
 * tailwind-merge, so a caller's class wins over a component's default instead of both landing on the element.
 */
const twMerge = extendTailwindMerge({ override: { theme: themeScales } })

export function cn(...inputs: CxOptions) {
  return twMerge(cx(inputs))
}
