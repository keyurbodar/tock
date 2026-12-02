import { createEffect, createSignal, onCleanup, Show, untrack } from "solid-js"
import { stackedThreadToast, toast } from "~/components/ui/toast"
import { behavior } from "~/lib/behavior"
import { Icon } from "~/components/ui/icon"
import { TockIcon } from "~/components/ui/tock-icon"
import type { OrbStatus } from "~/components/ui/orb"
import { MenuTrigger } from "~/components/ui/menu"
import { useNavigate, useParams } from "@solidjs/router"
import { glyphOf } from "../lib/glyph"
import { Skeleton } from "~/components/ui/skeleton"
import { app } from "../state/app"
import { STATUS_LABEL } from "../lib/status"
import { dirOf } from "../lib/dir"
import { IconButton } from "~/components/ui/button"
import { Input } from "~/components/ui/field"
import { threadMenu } from "../shell/thread-menu"
import { sidebarOpen, toggleSidebar } from "../shell/sidebar"
import { narrow } from "../shell/narrow"
import { unfold } from "./fold"

const LABEL: Record<OrbStatus, string> = STATUS_LABEL

export function Header(props: { title: string; glyph: ReturnType<typeof glyphOf> | undefined; status: OrbStatus | undefined; loading?: boolean; shape?: string }) {
  const [finding, setFinding] = createSignal(false)
  // Share copies the link and says so on itself: the icon becomes a check and its name becomes "Link copied". A failure is
  // t3code's copyThreadReference toast.
  const [shared, setShared] = createSignal<"yes">()
  const share = async () => {
    try {
      await navigator.clipboard.writeText(location.href)
    } catch (error) {
      toast(stackedThreadToast({ type: "error", title: "Failed to copy thread", description: error instanceof Error ? error.message : "An error occurred." }))
      return
    }
    setShared("yes")
    setTimeout(() => setShared(undefined), behavior.ackMs)
  }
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
  const navigate = useNavigate()
  const session = () => app.sessions.find((s) => s.id === params.id)
  const glyph = () => props.glyph ?? (params.id ? glyphOf(session() ?? { id: params.id }) : undefined)
  const status = () => (props.status && props.status !== "done" ? props.status : undefined)
  const title = () => (
    <>
      <span class={`inline-flex size-3.5 shrink-0 items-center justify-center ${glyph()?.hue ?? ""}`} aria-hidden="true">
        <Show when={glyph()}>{(g) => <TockIcon name={g().icon} color={g().tone} size={14} />}</Show>
      </span>
      <span data-slot="workspace-breadcrumb-text" class="block min-w-0 truncate [text-box:trim-both_cap_alphabetic] supports-[text-box:trim-both_cap_alphabetic]:py-1.5" dir={dirOf(props.title)}>
        <Show when={props.loading !== true} fallback={<Skeleton shape="pill" class="inline-block h-3.5 w-36 align-middle" />}>
          <span>{props.title}</span>
        </Show>
      </span>
    </>
  )
  return (
    <>
      <header data-chat-header class="absolute inset-x-0 top-0 z-20 flex h-[var(--workspace-topbar-height)] min-h-[var(--workspace-topbar-height)] shrink-0 items-center pl-(--workspace-gutter-start) pr-(--workspace-gutter-end) pointer-events-none [&>*]:pointer-events-auto">
        <h1 class="sr-only">{props.title}</h1>
        <div data-chat-header-start class="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
          <Show when={narrow() || !sidebarOpen()}>
            <IconButton label={narrow() ? "Channels" : "Open sidebar"} side="bottom" onClick={() => (untrack(narrow) ? navigate("/") : toggleSidebar(true))}>
              <Icon class="size-4" name="sidebar-simple" />
            </IconButton>
          </Show>
          <Show when={session()} fallback={<span class="group/thread-title inline-flex min-w-0 max-w-full items-center gap-1 rounded-sm text-left text-sm font-medium text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">{title()}</span>}>
            {(s) => (
              <MenuTrigger controller={threadMenu} payload={s()} class="group/thread-title inline-flex min-w-0 max-w-full items-center gap-1 rounded-sm text-left text-sm font-medium text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring cursor-pointer" aria-label={`${props.title}, channel options`}>
                {title()}
                <Icon name="caret-down" class="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover/thread-title:opacity-100 group-focus-visible/thread-title:opacity-100" />
              </MenuTrigger>
            )}
          </Show>
          {/* Duet's bar: the channel's icon, name and menu only. Run status lives on the turn's activity line and the sidebar row. */}
          <span class="sr-only" role="status">{status() ? LABEL[status()!] : ""}</span>
        </div>
        <div class="flex h-full shrink-0 items-center gap-1" data-finding={finding() ? "" : undefined}>
          <Show when={finding()}>
            <Finder onClose={() => setFinding(false)} />
          </Show>
          <IconButton label="Search in channel" side="bottom" aria-pressed={finding() ? "true" : "false"} onClick={() => setFinding((on) => !on)}>
            <Icon class="size-4" name="magnifying-glass" />
          </IconButton>
          <IconButton label={shared() === "yes" ? "Link copied" : "Share"} side="bottom" onClick={() => void share()}>
            <Icon class="size-4" name={shared() === "yes" ? "check" : "export"} />
          </IconButton>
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
    ranges[pick]?.startContainer.parentElement?.scrollIntoView({ block: "center", behavior: "smooth" })
  }
  createEffect(query, (q) => untrack(() => paint(q, 0)))
  const step = (by: number) => paint(query(), at() + by)
  onCleanup(() => {
    CSS.highlights.delete("t3-thread-find")
    CSS.highlights.delete("t3-thread-find-active")
  })
  queueMicrotask(() => input?.focus())
  return (
    <div data-find="" class="flex h-7 min-w-0 items-center gap-1 rounded-md bg-input pr-0.5 pl-2 shadow-xs/5" role="search">
      <span class="text-muted-foreground">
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
      <span class={"text-xs whitespace-nowrap tabular-nums " + (query().trim() && count() === 0 ? "text-destructive" : "text-muted-foreground")}>
        {!query().trim() ? "" : count() ? `${at() + 1} of ${count()}` : "No matches"}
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

