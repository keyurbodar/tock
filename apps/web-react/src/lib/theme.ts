import { withStorage } from "./web-storage"
export type YukiTheme = "lighter" | "moss"
export type YukiBubbleStrength = "soft" | "medium" | "deep"

const THEME_STORAGE_KEY = "kiko.theme.v1"
const BUBBLES_STORAGE_KEY = "kiko.bubbles.v1"

const THEME_META_COLOR: Record<YukiTheme, string> = {
  lighter: "#141414",
  moss: "#1B1C1A",
}

function isTheme(value: unknown): value is YukiTheme {
  return value === "lighter" || value === "moss"
}

function isBubbleStrength(value: unknown): value is YukiBubbleStrength {
  return value === "soft" || value === "medium" || value === "deep"
}

export function getStoredTheme(): YukiTheme {
  if (typeof window === "undefined") return "lighter"
  const stored = withStorage("local", (storage) => storage.getItem(THEME_STORAGE_KEY))
  if (isTheme(stored)) return stored
  const attr = document.documentElement.getAttribute("data-theme")
  return isTheme(attr) ? attr : "lighter"
}

export function getStoredBubbleStrength(): YukiBubbleStrength {
  if (typeof window === "undefined") return "medium"
  const stored = withStorage("local", (storage) => storage.getItem(BUBBLES_STORAGE_KEY))
  if (isBubbleStrength(stored)) return stored
  const attr = document.documentElement.getAttribute("data-bubbles")
  return isBubbleStrength(attr) ? attr : "medium"
}

export function applyTheme(theme: YukiTheme): void {
  if (typeof document === "undefined") return
  document.documentElement.setAttribute("data-theme", theme)
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute("content", THEME_META_COLOR[theme])
  withStorage("local", (storage) => storage.setItem(THEME_STORAGE_KEY, theme))
}

export function applyBubbleStrength(strength: YukiBubbleStrength): void {
  if (typeof document === "undefined") return
  document.documentElement.setAttribute("data-bubbles", strength)
  withStorage("local", (storage) => storage.setItem(BUBBLES_STORAGE_KEY, strength))
}

export function initTheme(): void {
  applyTheme(getStoredTheme())
  applyBubbleStrength(getStoredBubbleStrength())
}
