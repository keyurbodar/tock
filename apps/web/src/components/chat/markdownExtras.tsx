import { createSignal, onCleanup, Show } from "solid-js"
import type { JSX } from "@solidjs/web"
import { serializeTableElementToCsv, serializeTableElementToHtml, serializeTableElementToMarkdown } from "@tock/client/timeline/markdown-clipboard"
import { buttonClass } from "~/components/ui/button"
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "~/components/ui/collapsible"
import { Icon, type IconName } from "~/components/ui/icon"
import { Menu, MenuContent, MenuItem, MenuTrigger } from "~/components/ui/menu"
import { ScrollArea } from "~/components/ui/scroll-area"
import { TooltipLabel } from "~/components/ui/tooltip"
import { cn } from "~/lib/utils"

/**
 * ChatMarkdown's richer element renderers, loaded with Words (markdownWords.ts) since no tree exists before it: t3code's
 * MarkdownTable with its copy menu, its GitHub alert callouts and MarkdownDetails.
 */

type TableTextFormat = "markdown" | "csv" | "html"

const TABLE_COPY_SERIALIZERS: Record<TableTextFormat, (table: Element) => string> = {
  markdown: serializeTableElementToMarkdown,
  csv: serializeTableElementToCsv,
  html: serializeTableElementToHtml,
}

/** t3code:apps/web/src/components/chat/MarkdownTable.tsx: the table in a scroll-fade area and its copy menu (Markdown, CSV, HTML, PNG). */
export function MarkdownTable(props: { attributes: Record<string, string>; children: JSX.Element }) {
  let container!: HTMLDivElement
  const [copied, setCopied] = createSignal(false)
  let timer: ReturnType<typeof setTimeout> | undefined
  onCleanup(() => clearTimeout(timer))
  const done = () => {
    setCopied(true)
    clearTimeout(timer)
    timer = setTimeout(() => setCopied(false), 1200)
  }
  const canCopyPng = typeof ClipboardItem !== "undefined" && typeof navigator.clipboard?.write === "function"
  const copy = (format: TableTextFormat | "png") => {
    const table = container.querySelector("table")
    if (!table) return
    if (format === "png") {
      // The clipboard write starts inside the click; the PNG renderer loads on first use.
      const png = import("@tock/client/timeline/tablePng").then((module) => module.renderTablePng(table))
      return void navigator.clipboard.write([new ClipboardItem({ "image/png": png })]).then(done, () => undefined)
    }
    const text = TABLE_COPY_SERIALIZERS[format](table)
    // Plain-text targets get the markup; rich targets (mail, docs, wikis) paste a real table.
    if (format === "html" && canCopyPng) {
      return void navigator.clipboard
        .write([new ClipboardItem({ "text/plain": new Blob([text], { type: "text/plain" }), "text/html": new Blob([`<meta charset="utf-8">${text}`], { type: "text/html" }) })])
        .then(done, () => undefined)
    }
    void navigator.clipboard.writeText(text).then(done, () => undefined)
  }
  return (
    <div ref={container} class="chat-markdown-table-container">
      <ScrollArea chainVerticalScroll scrollFade class="w-full max-w-full">
        <table {...props.attributes}>{props.children}</table>
      </ScrollArea>
      {/* Stays within the row's px-1: the chat lane clips sideways overflow. */}
      <div class="mt-0.5 -mx-1 flex items-center justify-end select-none">
        <Menu onAction={(value) => copy(String(value) as TableTextFormat | "png")}>
          <TooltipLabel
            label={copied() ? "Copied" : "Copy table"}
            render={(trigger) => (
              <MenuTrigger {...trigger} class={buttonClass("ghost-muted", "icon-xs")} aria-label={copied() ? "Copied" : "Copy table"}>
                <Icon class="size-3" name={copied() ? "check" : "copy"} />
              </MenuTrigger>
            )}
          />
          <MenuContent align="end">
            <MenuItem value="markdown">Copy as Markdown</MenuItem>
            <MenuItem value="csv">Copy as CSV</MenuItem>
            <MenuItem value="html">Copy as HTML</MenuItem>
            <Show when={canCopyPng}>
              <MenuItem value="png">Copy as PNG</MenuItem>
            </Show>
          </MenuContent>
        </Menu>
      </div>
    </div>
  )
}

/** t3code's GITHUB_ALERT_PRESENTATIONS (ChatMarkdown.tsx), with Phosphor glyphs for its lucide ones. */
export const GITHUB_ALERT_PRESENTATIONS: Record<string, { label: string; icon: IconName; borderClassName: string; titleClassName: string }> = {
  insight: { label: "Insight", icon: "star", borderClassName: "border-info", titleClassName: "text-info" },
  note: { label: "Note", icon: "info", borderClassName: "border-blue-500/70", titleClassName: "text-blue-600 dark:text-blue-400" },
  tip: { label: "Tip", icon: "lightbulb", borderClassName: "border-emerald-500/70", titleClassName: "text-emerald-600 dark:text-emerald-400" },
  important: { label: "Important", icon: "chat-centered-text", borderClassName: "border-purple-500/70", titleClassName: "text-purple-600 dark:text-purple-400" },
  warning: { label: "Warning", icon: "warning", borderClassName: "border-amber-500/70", titleClassName: "text-amber-600 dark:text-amber-500" },
  caution: { label: "Caution", icon: "warning-octagon", borderClassName: "border-red-500/70", titleClassName: "text-red-600 dark:text-red-400" },
}

export function MarkdownAlert(props: { kind: string; dir?: string; children: JSX.Element }) {
  const alert = () => GITHUB_ALERT_PRESENTATIONS[props.kind]!
  return (
    <div role="note" data-markdown-alert={props.kind} dir={props.dir as "ltr" | "rtl" | "auto" | undefined} class={cn("my-1 border-s-2 ps-3", alert().borderClassName)}>
      <p data-thread-find-ignore="true" data-markdown-alert-label="" class={cn("flex items-center gap-1.5 font-medium", alert().titleClassName)}>
        <Icon class="size-3.5 shrink-0" name={alert().icon} />
        {alert().label}
      </p>
      {props.children}
    </div>
  )
}

/** t3code:apps/web/src/components/chat/MarkdownDetails.tsx: a disclosure between hairlines, its summary as the trigger. */
export function MarkdownDetails(props: { open: boolean; dir?: string; summary: JSX.Element; children: JSX.Element }) {
  return (
    <div class="my-2 border-y border-border/60" dir={props.dir as "ltr" | "rtl" | "auto" | undefined}>
      <Collapsible defaultOpen={props.open}>
        <CollapsibleTrigger class="flex w-full items-center gap-2 py-2 text-start text-sm font-medium text-foreground [&:dir(rtl):not([data-panel-open])_svg]:rotate-180 data-panel-open:[&_svg]:rotate-90">
          <Icon class="size-4 shrink-0 text-muted-foreground transition-transform" name="caret-right" />
          <span>{props.summary}</span>
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div class="pb-3 ps-6 text-foreground/[calc(90%+var(--appearance-contrast-boost)/10)]">{props.children}</div>
        </CollapsiblePanel>
      </Collapsible>
    </div>
  )
}
