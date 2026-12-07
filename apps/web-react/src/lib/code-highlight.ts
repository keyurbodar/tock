import { highlight, type TokenType } from "sugar-high"
import { lang } from "sugar-high/lang"
import { behavior } from "./behavior"

export const SUGAR_HIGH =
  "[--sh-class:var(--cds-text-tint-violet)] [--sh-identifier:var(--cds-text-primary)] [--sh-sign:var(--cds-text-secondary)] [--sh-property:var(--cds-text-secondary)] [--sh-entity:var(--cds-text-tint-blue)] [--sh-jsxliterals:var(--cds-text-primary)] [--sh-string:var(--cds-text-tint-green)] [--sh-keyword:var(--cds-text-tint-red)] [--sh-comment:var(--cds-text-muted)]"

/** The fence's first word, as T3Code's languageOfInfoString: `ts title=a.ts` is ts. */
export const fenceLanguage = (info: string | null | undefined) =>
  (info ?? "").trim().split(/\s+/)[0]?.toLowerCase() ?? ""

const EXT: Record<string, string> = {
  ts: "ts",
  tsx: "tsx",
  js: "js",
  jsx: "jsx",
  mjs: "js",
  cjs: "js",
  py: "python",
  rs: "rust",
  go: "go",
  rb: "ruby",
  java: "java",
  kt: "kotlin",
  swift: "swift",
  c: "c",
  h: "c",
  cpp: "cpp",
  cs: "csharp",
  php: "php",
  sh: "bash",
  bash: "bash",
  zsh: "bash",
  json: "json",
  yml: "yaml",
  yaml: "yaml",
  toml: "toml",
  md: "markdown",
  css: "css",
  html: "html",
  sql: "sql",
  gitignore: "shell",
  ini: "shell",
}

export function parseFence(
  info: string | null | undefined,
): { language: string; file?: { name: string; dir: string | null; lines: string | null } } {
  const raw = (info ?? "").trim()
  const ref = raw.match(/^(\d+):(\d+):(.+)$/)
  const path = ref ? ref[3]! : raw.includes("/") || raw.includes("\\") ? raw.split(/\s+/)[0]! : null
  if (path) {
    const name = path.split(/[\\/]/).pop() ?? path
    const dir = path.slice(0, Math.max(0, path.length - name.length)).replace(/[\\/]+$/, "") || null
    const ext = name.includes(".") ? name.split(".").pop()!.toLowerCase() : ""
    return {
      language: EXT[ext] ?? "text",
      file: { name, dir, lines: ref ? (ref[1] === ref[2] ? ref[1]! : `${ref[1]}-${ref[2]}`) : null },
    }
  }
  const word = fenceLanguage(raw)
  return { language: word === "gitignore" || word === "ini" ? "shell" : word || "text" }
}

export function dedent(code: string): string {
  const lines = code.split("\n")
  let min = Number.POSITIVE_INFINITY
  for (const line of lines) if (line.trim()) min = Math.min(min, /^[ \t]*/.exec(line)![0].length)
  return Number.isFinite(min) && min > 0 ? lines.map((line) => line.slice(min)).join("\n") : code
}

const grammar = (info: string | null | undefined) => lang(parseFence(info).language) ?? "plaintext"

const cache = new Map<string, string>()

export function highlightCode(code: string, info?: string | null, keep = true): string {
  const key = `${fenceLanguage(info)}\u0000${code}`
  const hit = cache.get(key)
  if (hit !== undefined) {
    cache.delete(key)
    cache.set(key, hit)
    return hit
  }
  const html = highlight(code, { lang: grammar(info) })
  if (!keep) return html
  cache.set(key, html)
  if (cache.size > behavior.codeCache) cache.delete(cache.keys().next().value!)
  return html
}

export function codeRanges(code: string, info?: string | null): { from: number; to: number; type: TokenType }[] {
  const out: { from: number; to: number; type: TokenType }[] = []
  let at = 0
  highlight(code, {
    lang: grammar(info),
    mark: (token) => {
      if (!token.value) return
      const from = code.indexOf(token.value, at)
      if (from < 0) return
      at = from + token.value.length
      if (token.type !== "space" && token.type !== "break") out.push({ from, to: at, type: token.type })
    },
  })
  return out
}
