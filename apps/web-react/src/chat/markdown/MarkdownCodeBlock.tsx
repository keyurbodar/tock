import { Copy01Icon, TextWrapIcon, Tick02Icon } from "@hugeicons/core-free-icons"
import { AppIcon } from "~/components/ui/huge-icon"
import { memo, useEffect, useRef, useState } from "react"
import { cn } from "~/lib/utils"
import { getCachedHighlight, highlightCacheKey, highlightCode, normalizeHighlightLanguage } from "./shiki"

export interface MarkdownCodeBlockProps {
  readonly code: string
  readonly language?: string
  readonly title?: string | null
  readonly isStreaming?: boolean
  readonly className?: string
}

const STREAM_HIGHLIGHT_DEBOUNCE_MS = 140
const COPY_FEEDBACK_MS = 1500

async function copyText(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // Fall through to execCommand fallback below.
    }
  }
  if (typeof document === "undefined") return false
  const textarea = document.createElement("textarea")
  textarea.value = text
  textarea.setAttribute("readonly", "")
  textarea.style.position = "fixed"
  textarea.style.opacity = "0"
  textarea.style.pointerEvents = "none"
  document.body.appendChild(textarea)
  textarea.select()
  let ok = false
  try {
    ok = document.execCommand("copy")
  } catch {
    ok = false
  }
  document.body.removeChild(textarea)
  return ok
}

export const MarkdownCodeBlock = memo(function MarkdownCodeBlock({
  code,
  language,
  title,
  isStreaming = false,
  className,
}: MarkdownCodeBlockProps) {
  const displayCode = code.endsWith("\n") ? code.slice(0, -1) : code
  const displayLang = (language ?? "").trim() || "text"
  const normalizedLang = normalizeHighlightLanguage(language)
  const cacheKey = highlightCacheKey(displayCode, language)
  const cachedHtml = getCachedHighlight(displayCode, language)

  const [highlighted, setHighlighted] = useState<{ readonly key: string; readonly html: string } | null>(() =>
    cachedHtml !== null ? { key: cacheKey, html: cachedHtml } : null,
  )
  const [wrapped, setWrapped] = useState(false)
  const [copied, setCopied] = useState(false)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) clearTimeout(copyTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (cachedHtml !== null || normalizedLang === "text" || !displayCode) return

    let cancelled = false
    const run = () => {
      void highlightCode(displayCode, language).then((html) => {
        if (!cancelled && html !== null) {
          setHighlighted({ key: cacheKey, html })
        }
      })
    }

    if (isStreaming) {
      const timer = setTimeout(run, STREAM_HIGHLIGHT_DEBOUNCE_MS)
      return () => {
        cancelled = true
        clearTimeout(timer)
      }
    }

    run()
    return () => {
      cancelled = true
    }
  }, [cachedHtml, cacheKey, displayCode, isStreaming, language, normalizedLang])

  const activeHtml = cachedHtml ?? (highlighted?.key === cacheKey ? highlighted.html : null)

  const handleCopy = () => {
    void copyText(displayCode).then((ok) => {
      if (!ok) return
      setCopied(true)
      if (copyTimerRef.current !== null) clearTimeout(copyTimerRef.current)
      copyTimerRef.current = setTimeout(() => {
        setCopied(false)
        copyTimerRef.current = null
      }, COPY_FEEDBACK_MS)
    })
  }

  return (
    <div
      dir="ltr"
      className={cn(
        "chat-markdown-codeblock my-[0.65rem] overflow-hidden rounded-lg border border-hairline bg-code text-start leading-snug",
        className,
      )}
      data-language={displayLang}
      data-wrap={wrapped ? "true" : "false"}
    >
      <div className="chat-markdown-codeblock-header flex items-center justify-between gap-2 border-b border-hairline px-3 py-1.5 select-none">
        <span className="inline-flex min-w-0 items-center gap-1.5 font-mono text-2xs font-badge text-secondary">
          <span className="truncate">{title ?? displayLang}</span>
        </span>
        <span className="flex shrink-0 items-center gap-0.5" role="toolbar" aria-label="Code block actions">
          <button
            type="button"
            aria-pressed={wrapped}
            aria-label={wrapped ? "Disable line wrap" : "Wrap lines"}
            title={wrapped ? "Disable line wrap" : "Wrap lines"}
            onClick={() => setWrapped((prev) => !prev)}
            className={cn(
              "inline-flex size-6 items-center justify-center rounded-sm transition-colors duration-snap ease-out",
              wrapped
                ? "bg-fill-secondary text-primary"
                : "text-secondary hover:bg-fill-ghost-hover hover:text-primary",
            )}
          >
            <AppIcon icon={TextWrapIcon} className="size-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label={copied ? "Copied" : "Copy code"}
            title={copied ? "Copied" : "Copy code"}
            onClick={handleCopy}
            className={cn(
              "inline-flex size-6 items-center justify-center rounded-sm transition-colors duration-snap ease-out",
              copied
                ? "text-success"
                : "text-secondary hover:bg-fill-ghost-hover hover:text-primary",
            )}
          >
            {copied ? (
              <AppIcon icon={Tick02Icon} className="size-3.5" aria-hidden="true" />
            ) : (
              <AppIcon icon={Copy01Icon} className="size-3.5" aria-hidden="true" />
            )}
          </button>
        </span>
      </div>
      <div className="chat-markdown-shiki tk-scroll">
        {activeHtml !== null ? (
          <div dangerouslySetInnerHTML={{ __html: activeHtml }} />
        ) : (
          <pre className="shiki">
            <code>{displayCode}</code>
          </pre>
        )}
      </div>
    </div>
  )
})
