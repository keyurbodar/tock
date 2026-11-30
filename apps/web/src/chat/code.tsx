import { createMemo, createSignal, onCleanup } from "solid-js"
import { highlight, type TokenType } from "sugar-high"
import { lang } from "sugar-high/lang"
import { Icon } from "@tock/ui/icon"
import { MorphIcon } from "@tock/ui/morph-icon"
import { IconButton } from "@tock/ui/button"
import { CodeFrame } from "@tock/ui/chat/code"

/** How long Copied stays on the copy button. */
const ACK_MS = 1400
/** Highlighted blocks kept in memory. */
const CACHE = 200

/** The fence's first word, as T3Code's languageOfInfoString: `ts title=a.ts` is ts. */
export const fenceLanguage = (info: string | null | undefined) => (info ?? "").trim().split(/\s+/)[0]?.toLowerCase() ?? ""

/** File extensions the highlighter knows, for fences that name a file instead of a language (Synara's codeFence). */
const EXT: Record<string, string> = { ts: "ts", tsx: "tsx", js: "js", jsx: "jsx", mjs: "js", cjs: "js", py: "python", rs: "rust", go: "go", rb: "ruby", java: "java", kt: "kotlin", swift: "swift", c: "c", h: "c", cpp: "cpp", cs: "csharp", php: "php", sh: "bash", bash: "bash", zsh: "bash", json: "json", yml: "yaml", yaml: "yaml", toml: "toml", md: "markdown", css: "css", html: "html", sql: "sql", gitignore: "ini" }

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
  return { language: word === "gitignore" ? "ini" : word || "text" }
}

/** Synara's dedentCode: the indent every non-empty line shares is removed, so a snippet lifted from deep inside a file sits flush left. */
export function dedent(code: string): string {
  const lines = code.split("\n")
  let min = Number.POSITIVE_INFINITY
  for (const line of lines) if (line.trim()) min = Math.min(min, /^[ \t]*/.exec(line)![0].length)
  return Number.isFinite(min) && min > 0 ? lines.map((line) => line.slice(min)).join("\n") : code
}

const grammar = (info: string | null | undefined) => lang(parseFence(info).language)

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
  if (cache.size > CACHE) cache.delete(cache.keys().next().value!)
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
 * One code block for every surface, after t3code's MarkdownCodeBlock, on @tock/ui CodeFrame: the language (or file) and
 * the wrap and copy actions in its head. While open (its fence has not closed yet) only whole lines are highlighted, so a
 * token landing mid-line re-renders nothing above it.
 */
export function CodeBlock(props: { code: string; lang?: string | null; open?: boolean }) {
  const [copied, setCopied] = createSignal(false)
  const [wrapped, setWrapped] = createSignal(false)
  let timer: ReturnType<typeof setTimeout> | undefined
  onCleanup(() => clearTimeout(timer))
  const fence = createMemo(() => parseFence(props.lang))
  const settled = createMemo(() => {
    if (!props.open) return dedent(props.code)
    const cut = props.code.lastIndexOf("\n")
    return cut < 0 ? "" : props.code.slice(0, cut + 1)
  })
  const html = createMemo(() => highlightCode(settled(), props.lang, !props.open))
  const tail = () => props.code.slice(settled().length)
  const copy = async () => {
    await navigator.clipboard.writeText(props.code.replace(/\n$/, ""))
    setCopied(true)
    clearTimeout(timer)
    timer = setTimeout(() => setCopied(false), ACK_MS)
  }
  const file = () => fence().file
  return (
    <div class="contents" data-react="code">
      <CodeFrame
        language={fence().language}
        streaming={props.open}
        wrap={wrapped()}
        titleHint={file() ? (file()!.dir ? file()!.dir + "/" : "") + file()!.name : undefined}
        title={
          file() ? (
            <>
              <Icon name="file-code" size="code-action" />
              <span class="text-foreground">{file()!.name}</span>
              {file()!.dir ? <span class="truncate">{file()!.dir}</span> : null}
              {file()!.lines ? <span class="tabular-nums">{file()!.lines}</span> : null}
            </>
          ) : (
            fence().language
          )
        }
        actions={
          <>
            <IconButton size="xs" label={wrapped() ? "Disable line wrap" : "Wrap lines"} aria-pressed={wrapped() ? "true" : "false"} onClick={() => setWrapped((on) => !on)}>
              <Icon name="arrow-u-down-left" size="code-action" />
            </IconButton>
            <IconButton size="xs" label={copied() ? "Copied" : "Copy code"} onClick={() => void copy()}>
              <MorphIcon name={copied() ? "check" : "copy"} size="code-action" />
            </IconButton>
          </>
        }
      >
        <span innerHTML={html()} />
        {tail()}
      </CodeFrame>
    </div>
  )
}
