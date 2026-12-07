import { MAIN_THREAD_ID } from "@tock/protocol"
import { createEffect, createSignal, onCleanup, Show, untrack } from "solid-js"
import { Icon, type IconName } from "~/components/ui/icon"
import { anyWorking, needsYou, pane, togglePane, type Pane } from "../state/workspace"
import type { OrbStatus } from "~/components/ui/orb"
import { MenuTrigger } from "~/components/ui/menu"
import { useNavigate, useParams } from "@solidjs/router"
import { glyphOf } from "../lib/glyph"
import { Skeleton } from "~/components/ui/skeleton"
import { app } from "../state/app"
import { STATUS_LABEL } from "../lib/status"
import { dirOf } from "../lib/dir"
import { buttonClass, IconButton } from "~/components/ui/button"
import { Input } from "~/components/ui/field"
import { threadMenu } from "../shell/thread-menu"
import { sidebarOpen, toggleSidebar } from "~/state/workspace"
import { narrow } from "~/lib/narrow"
import { unfold } from "./fold"
import { cn } from "~/lib/utils"

const LABEL: Record<OrbStatus, string> = STATUS_LABEL

export function Header(props: { title: string; glyph: ReturnType<typeof glyphOf> | undefined; status: OrbStatus | undefined; loading?: boolean; shape?: string }) {
  const [finding, setFinding] = createSignal(false)
  const onKey = (e: KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f" && !e.shiftKey) {
      e.preventDefault()
      // A Finder that is already open takes the key again as "select the query"; a new one selects as it mounts.
      if (untrack(finding)) document.querySelector<HTMLInputElement>("[data-find] input")?.select()
      else setFinding(true)
    }
  }
  addEventListener("keydown", onKey)
  onCleanup(() => removeEventListener("keydown", onKey))
  const params = useParams<{ id?: string }>()
  createEffect(
    () => params.id,
    () => void setFinding(false),
  )
  const navigate = useNavigate()
  const session = () => app.sessions.find((s) => s.id === params.id)
  const glyph = () => props.glyph ?? (params.id ? glyphOf(session() ?? { id: params.id }) : undefined)
  const status = () => (props.status && props.status !== "done" ? props.status : undefined)
  const glyphIcon = () => (
    <Show when={params.id !== MAIN_THREAD_ID} fallback={<Icon name="layers" class="size-4 text-channel-clay-ink [--icon-fill-opacity:0.3] [--icon-fill:currentColor]" />}>
      <Show when={glyph()}>{(g) => <Icon name={g().icon} variant="duet" class={cn("size-4", g().hue)} />}</Show>
    </Show>
  )
  const label = () => (
    <span class="min-w-0 truncate" dir={dirOf(props.title)} title={props.title}>
      <Skeleton loading={props.loading === true} id={props.shape ?? "chat-title"} label="Loading chat">
        <span>{props.title || "Untitled chat"}</span>
      </Skeleton>
    </span>
  )
  /** Duet's bar, measured: pt-md ps-lg pb-sm pe-1 over a fade from the page, three columns. The channel's name is a
   * small ghost button (its glyph, the name at the control weight, a 12px chevron at 60%) that opens the channel menu;
   * on the right sit the Tasks, Make and Sessions toggles, 28px ghosts with 20px icons, 8px apart. */
  return (
    <header
      data-chat-header
      class="pointer-events-none absolute inset-x-0 top-0 z-20 me-3 flex items-start gap-0 pt-md pb-sm ps-lg pe-1 *:pointer-events-auto before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:bottom-0 before:-z-1 before:bg-linear-to-b before:from-(--cds-page-bg) before:from-60% before:to-transparent"
    >
      <h1 class="sr-only">{props.title}</h1>
      <Show when={narrow() || !sidebarOpen()}>
        <span class="absolute start-2 top-2.5 grid size-avatar-md place-items-center">
          <IconButton variant="ghost-muted" label={narrow() ? "Channels" : "Show sidebar"} side="bottom" onClick={() => (untrack(narrow) ? navigate("/") : toggleSidebar(true))}>
            <Icon class="size-5" name="sidebar-simple" />
          </IconButton>
        </span>
      </Show>
      <div data-chat-header-start class={cn("flex min-w-0 flex-1 items-center pe-3", (narrow() || !sidebarOpen()) && "ps-6", finding() && "in-data-narrow:flex-none")}>
        <Show when={!(finding() && narrow())}>
          <Show
            when={session()}
            fallback={
              <span class={cn(buttonClass("ghost", "sm"), "pointer-events-none max-w-full gap-1")}>
                {glyphIcon()}
                {label()}
              </span>
            }
          >
            {(s) => (
              <MenuTrigger controller={threadMenu} payload={s()} class={cn(buttonClass("ghost", "sm"), "max-w-full gap-1")} aria-label={`${props.title}, channel options`}>
                <span class="flex min-w-0 items-center gap-1">
                  {glyphIcon()}
                  {label()}
                </span>
                <Icon name="caret-down" class="size-3 opacity-60" />
              </MenuTrigger>
            )}
          </Show>
        </Show>
        <span class="sr-only" role="status">{status() ? LABEL[status()!] : ""}</span>
      </div>
      <div class={cn("flex min-w-0 flex-1 items-center justify-end gap-2 ps-3", finding() && "in-data-narrow:flex-1")} data-finding={finding() ? "" : undefined}>
        <Show when={finding()}>
          <Finder onClose={() => setFinding(false)} />
        </Show>
        <Show when={!(finding() && narrow())}>
          <PaneToggle pane="tasks" label={needsYou() ? `Tasks, ${needsYou()} needs input` : "Tasks"} icon="list-checks" busy={anyWorking()} dot={needsYou() > 0} />
          <PaneToggle pane="make" label="Make" icon="shapes" />
          <PaneToggle pane="file" label="Files" icon="folder-simple" />
          <PaneToggle pane="sessions" label="Sessions" icon="laptop" />
        </Show>
      </div>
    </header>
  )
}

/** Duet's header toggles: 28px ghost icon buttons, holding the selected fill while their pane is open. Tasks spins while one
 * works and carries a dot while one needs you. */
function PaneToggle(props: { pane: Pane; label: string; icon: IconName; busy?: boolean; dot?: boolean }) {
  return (
    <IconButton variant="ghost-muted" label={props.label} side="bottom" class="aria-expanded:bg-fill-ghost-selected aria-expanded:text-primary" aria-expanded={pane() === props.pane ? "true" : "false"} onClick={() => togglePane(props.pane)}>
      <span class="relative grid">
        <Show when={props.busy} fallback={<Icon class="size-5" name={props.icon} />}>
          <span class="m-0.5 size-4 animate-spin rounded-full border-[1.5px] border-strong border-t-fill-accent" />
        </Show>
        <Show when={props.dot}>
          <span aria-hidden="true" class="absolute -end-px -top-px size-1.5 rounded-full bg-fill-warning ring-2 ring-(--cds-page-bg)" />
        </Show>
      </span>
    </IconButton>
  )
}

/** Find in chat: matches are painted with the CSS Custom Highlight API, so the transcript DOM is never touched. */
function Finder(props: { onClose: () => void }) {
  const [query, setQuery] = createSignal("")
  const [at, setAt] = createSignal(0)
  const [count, setCount] = createSignal(0)
  let ranges: Range[] = []
  let input: HTMLInputElement | undefined
  /** Find walks the transcript's text, so the chat's rows stay mounted while it is open. */
  queueMicrotask(() => dispatchEvent(new Event("tock:transcript-all")))
  onCleanup(() => dispatchEvent(new Event("tock:transcript-windowed")))
  const paint = (q: string, index: number) => {
    const root = document.querySelector("[data-timeline-viewport]:not([data-kept]) [data-timeline-column]")
    // Without the CSS Custom Highlight API the matches are still counted and stepped through, just not painted.
    const highlights = typeof Highlight === "undefined" ? undefined : CSS.highlights
    const all = highlights ? new Highlight() : undefined
    const current = highlights ? new Highlight() : undefined
    ranges = []
    if (root && q.trim()) {
      const needle = q.toLowerCase()
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.textContent?.toLowerCase() ?? ""
        for (let i = text.indexOf(needle); i !== -1; i = text.indexOf(needle, i + needle.length)) {
          const range = new Range()
          range.setStart(node, i)
          range.setEnd(node, i + needle.length)
          ranges.push(range)
        }
      }
    }
    const pick = ranges.length ? ((index % ranges.length) + ranges.length) % ranges.length : 0
    if (highlights && all && current) {
      ranges.forEach((range, i) => (i === pick ? current : all).add(range))
      highlights.set("t3-thread-find", all)
      highlights.set("t3-thread-find-active", current)
    }
    setCount(ranges.length)
    setAt(pick)
    unfold(ranges[pick]?.startContainer)
    ranges[pick]?.startContainer.parentElement?.scrollIntoView({ block: "center", behavior: "instant" })
  }
  createEffect(query, (q) => untrack(() => paint(q, 0)))
  const step = (by: number) => paint(query(), at() + by)
  onCleanup(() => {
    if (typeof Highlight === "undefined") return
    CSS.highlights.delete("t3-thread-find")
    CSS.highlights.delete("t3-thread-find-active")
  })
  queueMicrotask(() => (input?.focus(), input?.select()))
  return (
    <div data-find="" class="flex h-7 min-w-0 items-center gap-1 rounded-md bg-line-strong pr-0.5 pl-2" role="search">
      <span class="text-secondary">
        <Icon class="size-4" name="magnifying-glass" />
      </span>
      <Input
        bare
        class="w-40"
        ref={(el: HTMLInputElement) => (input = el)}
        value={query()}
        placeholder="Search in chat"
        aria-label="Search in chat"
        onValueChange={setQuery}
        onKeyDown={(e: KeyboardEvent) => {
          // An input method's Enter and Escape commit or cancel its composition; they are not the Finder's.
          if (e.isComposing || e.keyCode === 229) return
          if (e.key === "Enter") return e.preventDefault(), step(e.shiftKey ? -1 : 1)
          if (e.key !== "Escape") return
          // Escape closes the Finder and stops there: it does not also clear a reply or collapse the composer.
          e.preventDefault()
          e.stopPropagation()
          props.onClose()
        }}
      />
      <span class={cn("text-caption whitespace-nowrap tabular-nums", query().trim() && count() === 0 ? "text-danger" : "text-secondary")}>
        {!query().trim() ? "" : count() ? `${(at() + 1).toLocaleString()} of ${count().toLocaleString()}` : "No matches"}
      </span>
      <IconButton size="icon-xs" tip={false} label="Previous match" disabled={count() === 0} onClick={() => step(-1)}>
        <Icon class="size-3" name="caret-up" />
      </IconButton>
      <IconButton size="icon-xs" tip={false} label="Next match" disabled={count() === 0} onClick={() => step(1)}>
        <Icon class="size-3" name="caret-down" />
      </IconButton>
      <IconButton size="icon-xs" tip={false} label="Close search" onClick={() => props.onClose()}>
        <Icon class="size-3" name="x" />
      </IconButton>
    </div>
  )
}

