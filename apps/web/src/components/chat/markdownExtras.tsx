import { Show } from "solid-js"
import type { JSX } from "@solidjs/web"
import { serializeTableElementToCsv, serializeTableElementToHtml, serializeTableElementToMarkdown } from "@tock/client/timeline/markdown-clipboard"
import { buttonClass } from "~/components/ui/button"
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "~/components/ui/collapsible"
import { createCopy } from "~/components/ui/copy"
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
  const { copied, copy: write, copyPng } = createCopy({ timeout: 1200, target: { target: "the table", unavailable: "Copying needs a secure page (https) or a newer browser.", failure: "Couldn’t copy the table." } })
  const copy = (format: TableTextFormat | "png") => {
    const table = container.querySelector("table")
    if (!table) return
    if (format === "png") {
      // The clipboard write starts inside the click; the PNG renderer loads on first use.
      copyPng(() => import("@tock/client/timeline/tablePng").then((module) => module.renderTablePng(table)))
      return
    }
    const text = TABLE_COPY_SERIALIZERS[format](table)
    write(text, format === "html" ? { "text/html": `<meta charset="utf-8">${text}` } : undefined)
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
            <Show when={typeof ClipboardItem !== "undefined"}>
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
  insight: { label: "Insight", icon: "star", borderClassName: "border-info-solid", titleClassName: "text-info" },
  note: { label: "Note", icon: "info", borderClassName: "border-info-solid", titleClassName: "text-info dark:text-info" },
  tip: { label: "Tip", icon: "lightbulb", borderClassName: "border-success-solid", titleClassName: "text-success dark:text-success" },
  important: { label: "Important", icon: "chat-centered-text", borderClassName: "border-hue-purple-solid", titleClassName: "text-hue-purple dark:text-hue-purple" },
  warning: { label: "Warning", icon: "warning", borderClassName: "border-warning-solid", titleClassName: "text-warning dark:text-warning" },
  caution: { label: "Caution", icon: "warning-octagon", borderClassName: "border-danger-solid", titleClassName: "text-danger dark:text-danger" },
}

export function MarkdownAlert(props: { kind: string; dir?: string; children: JSX.Element }) {
  const alert = () => GITHUB_ALERT_PRESENTATIONS[props.kind]!
  return (
    <div /* lint-border-ok: the alert's leading rule is part of the markdown content */ role="note" data-markdown-alert={props.kind} dir={props.dir as "ltr" | "rtl" | "auto" | undefined} class={cn("my-1 border-s-2 ps-3", alert().borderClassName)}>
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
    <div /* lint-border-ok: hairlines around a disclosure inside markdown content, as rules are */ class="my-2 border-y border-border-faint" dir={props.dir as "ltr" | "rtl" | "auto" | undefined}>
      <Collapsible defaultOpen={props.open}>
        <CollapsibleTrigger class="flex w-full items-center gap-2 py-2 text-start text-sm font-medium text-fg [&:dir(rtl):not([data-panel-open])_svg]:rotate-180 data-panel-open:[&_svg]:rotate-90">
          <Icon class="size-4 shrink-0 text-fg-muted transition-transform duration-(--speed-feedback) ease-in-out-quart" name="caret-right" />
          <span>{props.summary}</span>
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div class="pb-3 ps-6 text-fg">{props.children}</div>
        </CollapsiblePanel>
      </Collapsible>
    </div>
  )
}
