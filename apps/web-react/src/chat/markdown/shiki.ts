import DOMPurify from "dompurify"
import type { BundledLanguage, Highlighter } from "shiki"

const SHIKI_THEME = "github-dark-default" as const
const MAX_CACHE_ENTRIES = 250
const MAX_HIGHLIGHT_CHARS = 100_000

const LANGUAGE_ALIASES: Record<string, string> = {
  "": "text",
  plaintext: "text",
  plain: "text",
  txt: "text",
  gitignore: "ini",
  env: "dotenv",
  sh: "bash",
  shell: "bash",
  zsh: "bash",
  yml: "yaml",
  py: "python",
  rb: "ruby",
  rs: "rust",
  ts: "typescript",
  js: "javascript",
  md: "markdown",
  dockerfile: "docker",
  objc: "objective-c",
}

const highlightCache = new Map<string, string>()

let shikiModulePromise: Promise<typeof import("shiki")> | null = null
let highlighterPromise: Promise<Highlighter> | null = null
const loadedLanguages = new Set<string>(["text"])
const loadingLanguages = new Map<string, Promise<boolean>>()
const unsupportedLanguages = new Set<string>()

export function normalizeHighlightLanguage(language: string | undefined): string {
  const cleaned = (language ?? "").trim().toLowerCase()
  return LANGUAGE_ALIASES[cleaned] ?? (cleaned || "text")
}

export function highlightCacheKey(code: string, language: string | undefined): string {
  return `${normalizeHighlightLanguage(language)}:${code}`
}

function lruGet(key: string): string | null {
  const cached = highlightCache.get(key)
  if (cached === undefined) return null
  highlightCache.delete(key)
  highlightCache.set(key, cached)
  return cached
}

function lruSet(key: string, html: string): void {
  if (highlightCache.has(key)) {
    highlightCache.delete(key)
  } else if (highlightCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = highlightCache.keys().next().value
    if (oldest !== undefined) highlightCache.delete(oldest)
  }
  highlightCache.set(key, html)
}

export function getCachedHighlight(code: string, language: string | undefined): string | null {
  if (!code) return null
  return lruGet(highlightCacheKey(code, language))
}

export function clearHighlightCache(): void {
  highlightCache.clear()
}

function loadShikiModule(): Promise<typeof import("shiki")> {
  if (!shikiModulePromise) {
    shikiModulePromise = import("shiki").catch((err) => {
      shikiModulePromise = null
      throw err
    })
  }
  return shikiModulePromise
}

async function getHighlighter(): Promise<{ readonly shiki: typeof import("shiki"); readonly highlighter: Highlighter }> {
  const shiki = await loadShikiModule()
  if (!highlighterPromise) {
    highlighterPromise = shiki
      .createHighlighter({
        themes: [SHIKI_THEME],
        langs: [],
      })
      .catch((err) => {
        highlighterPromise = null
        throw err
      })
  }
  const highlighter = await highlighterPromise
  return { shiki, highlighter }
}

async function ensureLanguageLoaded(
  shiki: typeof import("shiki"),
  highlighter: Highlighter,
  lang: string,
): Promise<boolean> {
  if (lang === "text" || unsupportedLanguages.has(lang)) return false
  if (loadedLanguages.has(lang)) return true

  const existing = loadingLanguages.get(lang)
  if (existing) return existing

  const promise = (async () => {
    const bundled = shiki.bundledLanguages as Record<string, unknown>
    if (!(lang in bundled)) {
      unsupportedLanguages.add(lang)
      return false
    }
    try {
      await highlighter.loadLanguage(lang as BundledLanguage)
      loadedLanguages.add(lang)
      return true
    } catch {
      unsupportedLanguages.add(lang)
      return false
    } finally {
      loadingLanguages.delete(lang)
    }
  })()

  loadingLanguages.set(lang, promise)
  return promise
}

function sanitizeShikiHtml(html: string): string {
  if (typeof window === "undefined" || typeof DOMPurify.sanitize !== "function") return html
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: ["pre", "code", "span"],
    ALLOWED_ATTR: ["class", "style", "tabindex"],
  })
}

export async function highlightCode(code: string, language: string | undefined): Promise<string | null> {
  if (!code || code.length > MAX_HIGHLIGHT_CHARS) return null
  const lang = normalizeHighlightLanguage(language)
  if (lang === "text" || unsupportedLanguages.has(lang)) return null

  const key = `${lang}:${code}`
  const cached = lruGet(key)
  if (cached !== null) return cached

  try {
    const { shiki, highlighter } = await getHighlighter()
    const ready = await ensureLanguageLoaded(shiki, highlighter, lang)
    if (!ready) return null

    const rawHtml = highlighter.codeToHtml(code, {
      lang,
      theme: SHIKI_THEME,
    })
    const safeHtml = sanitizeShikiHtml(rawHtml)
    lruSet(key, safeHtml)
    return safeHtml
  } catch {
    return null
  }
}
