import { loadPierreIcons, PierreEntryIcon, pierreIcons } from "~/components/chat/PierreEntryIcon"
import { cn } from "~/lib/utils"
import { TooltipLabel } from "~/components/ui/tooltip"
import { createMemo, createSignal, For, Show } from "solid-js"
import type { JSX } from "@solidjs/web"
import { IconButton } from "~/components/ui/button"
import { createCopy } from "~/components/ui/copy"
import { Icon } from "~/components/ui/icon"
import { highlightCode } from "~/lib/code-highlight"
import { MiddleTruncate } from "~/components/ui/middle-truncate"
import { narrow } from "~/lib/narrow"

/**
 * t3code:apps/web/src/components/chat/MarkdownCodeBlock.tsx: its frame, header and actions with their classes as written.
 * Tock keeps its own highlighter (sugar-high, ~/chat/code) in t3code's chat-markdown-shiki slot, and its Phosphor icons;
 * Pierre file icons stay out, so the title is the fence's title or language as text.
 */
/**
 * Tock's highlighter (sugar-high) paints with these custom properties. Their colours are t3code's dark code theme,
 * pierre-dark (t3code:apps/web/src/lib/diffRendering.ts DIFF_THEME_NAMES; @pierre/theme themes/pierre-dark.json tokenColors):
 * entity.name.type, editor.foreground, punctuation, support.type.property-name, entity.name.function, string, keyword, comment.
 */
export const SUGAR_HIGH =
  "[--sh-class:var(--cds-text-tint-violet)] [--sh-identifier:var(--cds-text-primary)] [--sh-sign:var(--cds-text-secondary)] [--sh-property:var(--cds-text-secondary)] [--sh-entity:var(--cds-text-tint-blue)] [--sh-jsxliterals:var(--cds-text-primary)] [--sh-string:var(--cds-text-tint-green)] [--sh-keyword:var(--cds-text-tint-red)] [--sh-comment:var(--cds-text-muted)]"

export function MarkdownCodeBlockFrame(props: { language: string; fenceTitle: string | null; wrapped?: boolean; actions?: JSX.Element; children: JSX.Element }) {
  return (
    <div
      dir="ltr"
      class="chat-markdown-codeblock my-[0.65rem] text-start overflow-hidden rounded-lg bg-code leading-snug"
      data-language={props.language}
      data-wrap={props.wrapped === false ? "false" : "true"}
    >
      <div data-thread-find-ignore="" class="chat-markdown-codeblock-header flex items-center justify-between gap-2 pt-1.5 pr-1.5 pb-0 pl-3 select-none">
        <span class="inline-flex min-w-0 items-center gap-1.5 font-mono text-2xs">
          <MarkdownCodeBlockTitleContent fenceTitle={props.fenceTitle} language={props.language} />
        </span>
        {props.actions}
      </div>
      {props.children}
    </div>
  )
}

/** t3code's MarkdownCodeBlockTitleContent: a fence title with its file icon; a language with a specific Pierre icon shows only the icon, named in a tooltip; any other language as text. */
function MarkdownCodeBlockTitleContent(props: { fenceTitle: string | null; language: string }) {
  void loadPierreIcons()
  const fileName = () => pierreIcons()?.syntheticFileNameForLanguageId(props.language)
  const iconOnly = () => {
    const name = fileName()
    return name && pierreIcons()!.hasSpecificPierreIconForFileName(name) ? name : null
  }
  return (
    <Show
      when={props.fenceTitle}
      fallback={
        <Show when={iconOnly()} fallback={<span class="truncate">{props.language}</span>}>
          {(name) => (
            <TooltipLabel
              label={props.language}
              render={(trigger) => (
                <span {...trigger} class="inline-flex shrink-0 rounded-sm" aria-label={`Language: ${props.language}`}>
                  <PierreEntryIcon pathValue={name()} class="size-3.5" />
                </span>
              )}
            />
          )}
        </Show>
      }
    >
      {(title) => (
        <>
          <PierreEntryIcon pathValue={title()} class="size-3.5" />
          <MiddleTruncate text={title()} split="path" />
        </>
      )}
    </Show>
  )
}

/**
 * t3code:apps/web/src/lib/incrementalHighlighting.ts createIncrementalHighlightedDocument on Tock's highlighter: lines a
 * stream has completed stay as they were and only the unfinished tail is highlighted per chunk. sugar-high has no stream
 * tokenizer, so the completed prefix is re-tokenized once per finished line (never per chunk), which keeps multi-line
 * comments and strings correct. Text that is not an extension of the last call starts over.
 */
function createIncrementalHighlightedLines() {
  let previous = ""
  let stable: string[] = []
  return (code: string, language: string): string[] => {
    if (!code.startsWith(previous)) stable = []
    previous = code
    const cut = code.lastIndexOf("\n")
    const completed = cut < 0 ? 0 : code.slice(0, cut).split("\n").length
    if (completed !== stable.length) stable = completed === 0 ? [] : highlightCode(code.slice(0, cut), language, false).split("\n")
    const tail = code.slice(cut + 1)
    return tail ? [...stable, highlightCode(tail, language, false)] : stable
  }
}

export function MarkdownCodeBlock(props: { code: string; language: string; fenceTitle: string | null; isStreaming: boolean }) {
  // t3code's SuspenseShikiCodeBlock: a block that streamed keeps its line renderer after the stream ends, so the closing
  // fence neither swaps the lines for one cached HTML string (which cleared a selection) nor highlights the whole block
  // again; a finished block that never streamed takes the cached HTML.
  let streamed = false
  const hasStreamed = createMemo(() => (streamed = streamed || props.isStreaming))
  const incremental = createIncrementalHighlightedLines()
  const lines = createMemo(() => (hasStreamed() ? incremental(props.code, props.language) : []))
  const { copied, copy } = createCopy({ timeout: 1200, target: { target: "the code", unavailable: "Copying needs a secure page (https) or a newer browser.", failure: "Couldn’t copy the code." } })
  const [wrapOverride, setWrapOverride] = createSignal<boolean | null>(null)
  // A narrow window scrolls code sideways instead of wrapping it into a ribbon.
  const wrapped = () => wrapOverride() ?? !narrow()
  const handleCopy = () => copy(props.code.endsWith("\n") ? props.code.slice(0, -1) : props.code)
  return (
    <MarkdownCodeBlockFrame
      language={props.language}
      fenceTitle={props.fenceTitle}
      wrapped={wrapped()}
      actions={
        <span class="flex items-center gap-0.5" role="toolbar" aria-label="Code block actions">
          <IconButton variant={wrapped() ? "secondary" : "ghost-muted"} size="icon-xs" aria-pressed={wrapped() ? "true" : "false"} onClick={() => setWrapOverride(!wrapped())} label={wrapped() ? "Disable line wrap" : "Wrap lines"}>
            <Icon name="arrow-u-down-left" class="size-3" />
          </IconButton>
          <IconButton variant="ghost-muted" size="icon-xs" onClick={handleCopy} label={copied() ? "Copied" : "Copy code"}>
            <Show when={copied()} fallback={<Icon name="copy" class="size-3" />}>
              <Icon name="check" class="size-3 transition-[scale,opacity] duration-snap ease-out starting:scale-50 starting:opacity-0" />
            </Show>
          </IconButton>
        </span>
      }
    >
      <div class={cn("chat-markdown-shiki", SUGAR_HIGH)}>
        <pre class="shiki">
          <Show when={hasStreamed()} fallback={<code innerHTML={highlightCode(props.code, props.language)} />}>
            <code>
              <For each={lines()} keyed={false}>
                {(line, index) => (
                  <>
                    {index > 0 ? "\n" : ""}
                    <span innerHTML={line()} />
                  </>
                )}
              </For>
            </code>
          </Show>
        </pre>
      </div>
    </MarkdownCodeBlockFrame>
  )
}
