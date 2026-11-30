import type { JSX } from "@solidjs/web"
import { Show } from "solid-js"

/**
 * A code block (CDS Chat UX · 06 Markdown, code & media; t3code's MarkdownCodeBlock): the card ground at radius 8, a 32px
 * head with the language or file and its actions, mono 12/18 lines that scroll sideways (or wrap), capped in height.
 */
export function CodeFrame(props: { title: JSX.Element; titleHint?: string; actions: JSX.Element; wrap?: boolean; streaming?: boolean; language?: string; children: JSX.Element }) {
  return (
    <figure dir="ltr" data-language={props.language} data-streaming={props.streaming ? "" : undefined} class="tds-code flex max-w-full min-w-0 flex-col overflow-hidden rounded-lg bg-card shadow-card">
      <figcaption class="flex h-control-base items-center justify-between gap-2 pr-1 pl-3 font-mono text-xs text-muted-foreground-2 select-none">
        <span class="flex min-w-0 items-center gap-1.5 truncate" title={props.titleHint}>
          {props.title}
        </span>
        <span class="flex flex-none items-center gap-0.5" role="toolbar" aria-label="Code block actions">
          {props.actions}
        </span>
      </figcaption>
      <pre tabindex="0" data-edge-fade="both" class={"tds-code-body max-h-96 overflow-auto px-3 pb-3 font-mono text-(length:--font-size-code,var(--text-xs)) leading-snug text-foreground [tab-size:2] " + (props.wrap ? "whitespace-pre-wrap break-words" : "whitespace-pre")}>
        <code>{props.children}</code>
      </pre>
    </figure>
  )
}

/** A card a tool leaves in the chat (t3code ProposedPlanCard on Capy's card ground). */
export function ToolCardFrame(props: { icon: JSX.Element; title: string; aside?: JSX.Element; children: JSX.Element; actions?: JSX.Element }) {
  return (
    <section class="flex w-full max-w-lg min-w-0 flex-col gap-2 self-start rounded-xl bg-card p-3 shadow-card">
      <header class="flex min-w-0 items-center gap-2 text-sm">
        <span class="flex-none text-muted-foreground-2">{props.icon}</span>
        <b class="min-w-0 flex-1 truncate font-medium text-foreground" dir="auto">
          {props.title}
        </b>
        <Show when={props.aside}>
          <span class="flex-none text-xs text-muted-foreground-2 tabular-nums">{props.aside}</span>
        </Show>
      </header>
      {props.children}
      <Show when={props.actions}>
        <div class="flex flex-wrap items-center gap-2 pt-1">{props.actions}</div>
      </Show>
    </section>
  )
}
