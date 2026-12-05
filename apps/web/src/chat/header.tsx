import { createEffect, createSignal, onCleanup, Show, untrack } from "solid-js"
import { stackedThreadToast, toast } from "~/components/ui/toast"
import { behavior } from "~/lib/behavior"
import { createCopy } from "~/components/ui/copy"
import { Icon } from "~/components/ui/icon"
import type { OrbStatus } from "~/components/ui/orb"
import { MenuTrigger } from "~/components/ui/menu"
import { useNavigate, useParams } from "@solidjs/router"
import { glyphOf } from "../lib/glyph"
import { Skeleton } from "~/components/ui/skeleton"
import { Morph } from "~/components/ui/morph"
import { app } from "../state/app"
import { STATUS_LABEL } from "../lib/status"
import { dirOf } from "../lib/dir"
import { IconButton } from "~/components/ui/button"
import { Input } from "~/components/ui/field"
import { threadMenu } from "../shell/thread-menu"
import { sidebarOpen, toggleSidebar } from "../shell/sidebar"
import { narrow } from "../shell/narrow"
import { unfold } from "./fold"
import { cn } from "~/lib/utils"

const LABEL: Record<OrbStatus, string> = STATUS_LABEL

export function Header(props: { title: string; glyph: ReturnType<typeof glyphOf> | undefined; status: OrbStatus | undefined; loading?: boolean; shape?: string }) {
  const [finding, setFinding] = createSignal(false)
  // Share copies the link and says so on itself: the icon becomes a check and its name becomes "Link copied". A failure is
  // t3code's copyThreadReference toast.
  const shareCopy = createCopy({
    timeout: behavior.ackMs,
    target: { target: "the channel link", unavailable: "Copying needs a secure page (https) or a newer browser.", failure: "Couldn’t copy link" },
    onError: (error) => toast(stackedThreadToast({ type: "error", title: "Couldn’t copy link", description: "Your browser didn’t allow copying. Try again.", data: { detail: error.message } })),
  })
  const onKey = (e: KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f" && !e.shiftKey) {
      e.preventDefault()
      setFinding(true)
      document.querySelector<HTMLInputElement>("[data-find] input")?.select()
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
  const title = () => (
    <>
      <span class={cn("inline-flex size-3.5 shrink-0 items-center justify-center", glyph()?.hue)} aria-hidden="true">
        <Show when={glyph()}>{(g) => <Icon name={g().icon} variant="duet" class="size-3.5" />}</Show>
      </span>
      <span data-slot="workspace-breadcrumb-text" class="block min-w-0 truncate [contain:layout_paint] [text-box:trim-both_cap_alphabetic] supports-[text-box:trim-both_cap_alphabetic]:py-1.5" dir={dirOf(props.title)} title={props.title}>
        <Skeleton loading={props.loading === true} id={props.shape ?? "chat-title"} label="Loading chat">
          <Morph text={props.title || "Untitled chat"} key={params.id} />
        </Skeleton>
      </span>
    </>
  )
  return (
    <>
      <header data-chat-header class="absolute inset-x-0 top-0 z-20 flex h-[var(--workspace-topbar-height)] min-h-[var(--workspace-topbar-height)] shrink-0 items-center pl-(--workspace-gutter-start) pr-(--workspace-gutter-end) pointer-events-none [&>*]:pointer-events-auto">
        <h1 class="sr-only font-medium">{props.title}</h1>
        <div data-chat-header-start class={cn("flex min-h-5.5 min-w-0 flex-1 items-center gap-2 sm:gap-3", finding() && "in-data-narrow:flex-none")}>
          <Show when={narrow() || !sidebarOpen()}>
            <IconButton label={narrow() ? "Channels" : "Open sidebar"} side="bottom" onClick={() => (untrack(narrow) ? navigate("/") : toggleSidebar(true))}>
              <Icon class="size-4" name="sidebar-simple" />
            </IconButton>
          </Show>
          <Show when={!(finding() && narrow())}>
            <Show when={session()} fallback={<span class="group/thread-title inline-flex min-w-0 max-w-full items-center gap-1 rounded-4 text-left text-sm font-medium text-fg focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus">{title()}</span>}>
              {(s) => (
                <MenuTrigger controller={threadMenu} payload={s()} class="group/thread-title inline-flex min-w-0 max-w-full items-center gap-1 rounded-4 text-left text-sm font-medium text-fg focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus cursor-pointer" aria-label={`${props.title}, channel options`}>
                  {title()}
                  <Icon name="caret-down" class="size-3.5 shrink-0 text-fg-muted opacity-0 transition-opacity duration-(--speed-instant) group-hover/thread-title:opacity-100 group-hover/thread-title:duration-(--speed-feedback) group-focus-visible/thread-title:opacity-100 pointer-coarse:opacity-100" />
                </MenuTrigger>
              )}
            </Show>
          </Show>
          {/* Duet's bar: the channel's icon, name and menu only. Run status lives on the turn's activity line and the sidebar row. */}
          <span class="sr-only" role="status">{status() ? LABEL[status()!] : ""}</span>
        </div>
        <div class={cn("flex h-full items-center gap-1", finding() ? "min-w-0 in-data-narrow:flex-1" : "shrink-0")} data-finding={finding() ? "" : undefined}>
          <Show when={finding()}>
            <Finder onClose={() => setFinding(false)} />
          </Show>
          <Show when={!(finding() && narrow())}>
            <IconButton label="Search in channel" side="bottom" aria-pressed={finding() ? "true" : "false"} onClick={() => setFinding((on) => !on)}>
              <Icon class="size-4" name="magnifying-glass" />
            </IconButton>
            <IconButton label={shareCopy.copied() ? "Link copied" : "Share"} side="bottom" onClick={() => shareCopy.copy(location.href)}>
              <Show when={shareCopy.copied()} fallback={<Icon class="size-4" name="export" />}>
                <Icon class="size-4 transition-[scale,opacity] duration-(--speed-feedback) ease-out-quint starting:scale-50 starting:opacity-0" name="check" />
              </Show>
            </IconButton>
          </Show>
        </div>
      </header>
    </>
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
    const all = new Highlight()
    const current = new Highlight()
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
    ranges.forEach((range, i) => (i === pick ? current : all).add(range))
    CSS.highlights.set("t3-thread-find", all)
    CSS.highlights.set("t3-thread-find-active", current)
    setCount(ranges.length)
    setAt(pick)
    unfold(ranges[pick]?.startContainer)
    ranges[pick]?.startContainer.parentElement?.scrollIntoView({ block: "center", behavior: "instant" })
  }
  createEffect(query, (q) => untrack(() => paint(q, 0)))
  const step = (by: number) => paint(query(), at() + by)
  onCleanup(() => {
    CSS.highlights.delete("t3-thread-find")
    CSS.highlights.delete("t3-thread-find-active")
  })
  queueMicrotask(() => input?.focus())
  return (
    <div data-find="" class="flex h-7 min-w-0 items-center gap-1 rounded-6 bg-border-strong pr-0.5 pl-2" role="search">
      <span class="text-fg-muted">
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
          if (e.key === "Enter") step(e.shiftKey ? -1 : 1)
          if (e.key === "Escape") props.onClose()
        }}
      />
      <span class={cn("text-xs whitespace-nowrap tabular-nums", query().trim() && count() === 0 ? "text-danger" : "text-fg-muted")}>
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

