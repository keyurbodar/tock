import { createMemo } from "solid-js"
import { behavior } from "~/lib/behavior"
import { highlight, type TokenType } from "sugar-high"
import { lang } from "sugar-high/lang"
import { cn } from "~/lib/utils"
import { MarkdownCodeBlock } from "~/components/chat/MarkdownCodeBlock"

/** The fence's first word, as T3Code's languageOfInfoString: `ts title=a.ts` is ts. */
export const fenceLanguage = (info: string | null | undefined) => (info ?? "").trim().split(/\s+/)[0]?.toLowerCase() ?? ""

/** File extensions the highlighter knows, for fences that name a file instead of a language (Synara's codeFence). */
const EXT: Record<string, string> = { ts: "ts", tsx: "tsx", js: "js", jsx: "jsx", mjs: "js", cjs: "js", py: "python", rs: "rust", go: "go", rb: "ruby", java: "java", kt: "kotlin", swift: "swift", c: "c", h: "c", cpp: "cpp", cs: "csharp", php: "php", sh: "bash", bash: "bash", zsh: "bash", json: "json", yml: "yaml", yaml: "yaml", toml: "toml", md: "markdown", css: "css", html: "html", sql: "sql", gitignore: "shell", ini: "shell" }

/** A fence's info string as Synara's parseCodeFenceInfo reads it: a language, or a file reference (Cursor-style `10:20:path`, or a bare path) with its name, directory and line range. MIT, T3 Tools Inc. */
export function parseFence(info: string | null | undefined): { language: string; file?: { name: string; dir: string | null; lines: string | null } } {
  const raw = (info ?? "").trim()
  const ref = raw.match(/^(\d+):(\d+):(.+)$/)
  const path = ref ? ref[3]! : raw.includes("/") || raw.includes("\\") ? raw.split(/\s+/)[0]! : null
  if (path) {
    const name = path.split(/[\\/]/).pop() ?? path
    const dir = path.slice(0, Math.max(0, path.length - name.length)).replace(/[\\/]+$/, "") || null
    const ext = name.includes(".") ? name.split(".").pop()!.toLowerCase() : ""
    return { language: EXT[ext] ?? "text", file: { name, dir, lines: ref ? (ref[1] === ref[2] ? ref[1]! : `${ref[1]}-${ref[2]}`) : null } }
  }
  const word = fenceLanguage(raw)
  return { language: word === "gitignore" || word === "ini" ? "shell" : word || "text" }
}

/** Synara's dedentCode: the indent every non-empty line shares is removed, so a snippet lifted from deep inside a file sits flush left. */
export function dedent(code: string): string {
  const lines = code.split("\n")
  let min = Number.POSITIVE_INFINITY
  for (const line of lines) if (line.trim()) min = Math.min(min, /^[ \t]*/.exec(line)![0].length)
  return Number.isFinite(min) && min > 0 ? lines.map((line) => line.slice(min)).join("\n") : code
}

/** A language the highlighter doesn't know is plain text, not JavaScript (sugar-high's default). */
const grammar = (info: string | null | undefined) => lang(parseFence(info).language) ?? "plaintext"

/** Finished blocks never change, so their highlighted HTML is shared by every mount (T3Code highlightedCodeCache). */
const cache = new Map<string, string>()

/** The one highlighter: agent replies, user bubbles, the lightbox and the composer all colour code here. */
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

/** The same tokens as ranges into the code, for an editor that colours text it does not own (ProseMirror decorations). */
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

/**
 * Code outside a reply (lightbox sources, notebook cells, a mermaid fence that could not draw): t3code's MarkdownCodeBlock,
 * inside the chat-markdown scope its index.css rules hang on. A fence naming a file shows that path as its title.
 */
export function CodeBlock(props: { code: string; lang?: string | null; open?: boolean; class?: string }) {
  const fence = createMemo(() => parseFence(props.lang))
  const title = () => {
    const file = fence().file
    return file ? (file.dir ? file.dir + "/" : "") + file.name : null
  }
  return (
    <div class={cn("chat-markdown w-full min-w-0", props.class)}>
      <MarkdownCodeBlock code={props.open ? props.code : dedent(props.code)} language={fence().language} fenceTitle={title()} isStreaming={props.open ?? false} />
    </div>
  )
}
