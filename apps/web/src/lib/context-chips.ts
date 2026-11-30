import { CONTEXT_CHIP_VARIABLES } from "@tock/client/contextChipPalette"

/** t3code's applyContextChipVariables (themePalette.ts) for its default theme: each chip kind's accent on :root. */
export function applyContextChipPalette(root: HTMLElement = document.documentElement) {
  const appearance = root.classList.contains("dark") ? "dark" : "light"
  for (const [name, value] of Object.entries(CONTEXT_CHIP_VARIABLES[appearance])) root.style.setProperty(name, value)
}
