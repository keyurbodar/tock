import { createEffect, createSignal, onCleanup, Show, untrack } from "solid-js"
import { behavior } from "@tock/tokens/cds"
import { Icon } from "@tock/ui/icon"
import { TockIcon } from "@tock/ui/tock-icon"
import type { OrbStatus } from "@tock/ui/orb"
import { TextMorph } from "@tock/motion"
import { MenuTrigger } from "@tock/ui/menu"
import { useNavigate, useParams } from "@solidjs/router"
import { glyphOf } from "../lib/glyph"
import { Skeleton, scrollBehavior } from "@tock/motion"
import { app } from "../state/app"
import { visibleTimeout } from "../lib/socket"
import { STATUS_LABEL } from "../lib/status"
import { dirOf } from "../lib/dir"
import { MorphIcon } from "@tock/ui/morph-icon"
import { IconButton } from "@tock/ui/button"
import { Input } from "@tock/ui/field"
import { Banner } from "@tock/ui/alert"
import { threadMenu } from "../shell/thread-menu"
import { sidebarOpen, toggleSidebar } from "../shell/sidebar"
import { narrow } from "../shell/narrow"
import { unfold } from "./fold"

const LABEL: Record<OrbStatus, string> = STATUS_LABEL

export function Header(props: { title: string; glyph: ReturnType<typeof glyphOf> | undefined; status: OrbStatus | undefined; loading?: boolean; shape?: string }) {
  const [finding, setFinding] = createSignal(false)
  // Share copies the link and says so on itself: the icon becomes a check and its name becomes "Link copied".
  const [shared, setShared] = createSignal<"yes" | "no">()
  const share = async () => {
    try {
      await navigator.clipboard.writeText(location.href)
      setShared("yes")
    } catch {
      setShared("no")
    }
    setTimeout(() => setShared(undefined), behavior.ackMs)
  }
  const onKey = (e: KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f" && !e.shiftKey) {
      e.preventDefault()
      setFinding(true)
      document.querySelector<HTMLInputElement>(".tds-find input")?.select()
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
      <span class={`tds-ttl-icon ${glyph()?.hue ?? ""}`} aria-hidden="true">
        <Show when={glyph()}>{(g) => <TockIcon name={g().icon} color={g().tone} size={16} />}</Show>
      </span>
      <span class="tds-header-title" dir={dirOf(props.title)}>
        <Skeleton inline id={props.shape} label="Loading channel name" loading={props.loading === true} sample={() => <span>Planning the week</span>}>
          {/* Switching chats morphs the title from the last one instead of swapping it (Keyur's navigation morphs). */}
          <span>
            <TextMorph value={props.title} mode="calm" />
          </span>
        </Skeleton>
      </span>
    </>
  )
  return (
    <>
      <header class="tds-header">
        <span class="tds-header-band" aria-hidden="true" />
        <h1 class="sr-only">{props.title}</h1>
        <div class="tds-header-start">
          <Show when={narrow() || !sidebarOpen()}>
            <IconButton label={narrow() ? "Channels" : "Open sidebar"} side="bottom" onClick={() => (untrack(narrow) ? navigate("/") : toggleSidebar(true))}>
              <Icon name="sidebar-simple" size="bar" />
            </IconButton>
          </Show>
          <Show when={session()} fallback={<span class="tds-ttl" data-static="">{title()}</span>}>
            {(s) => (
              <MenuTrigger controller={threadMenu} payload={s()} class="tds-ttl" aria-label={`${props.title}, channel options`}>
                {title()}
                <Icon name="caret-down" size="caret" class="tds-ttl-cv" />
              </MenuTrigger>
            )}
          </Show>
          {/* Duet's bar: the channel's icon, name and menu only. Run status lives on the turn's activity line and the sidebar row. */}
          <span class="sr-only" role="status">{status() ? LABEL[status()!] : ""}</span>
        </div>
        <div class="tds-header-actions" data-finding={finding() ? "" : undefined}>
          <Show when={finding()}>
            <Finder onClose={() => setFinding(false)} />
          </Show>
          <IconButton label="Search in channel" side="bottom" aria-pressed={finding() ? "true" : "false"} onClick={() => setFinding((on) => !on)}>
            <Icon name="magnifying-glass" size="bar" />
          </IconButton>
          <IconButton label={shared() === "yes" ? "Link copied" : shared() === "no" ? "Couldn’t copy" : "Share"} side="bottom" onClick={() => void share()}>
            <MorphIcon name={shared() === "yes" ? "check" : "export"} size="bar" />
          </IconButton>
        </div>
      </header>
      <OfflineBanner />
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
  queueMicrotask(() => dispatchEvent(new Event("tds-transcript-all")))
  const paint = (q: string, index: number) => {
    const root = document.querySelector(".tds-transcript:not([data-kept]) .tds-column")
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
    CSS.highlights.set("tds-find", all)
    CSS.highlights.set("tds-find-on", current)
    setCount(ranges.length)
    setAt(pick)
    unfold(ranges[pick]?.startContainer)
    ranges[pick]?.startContainer.parentElement?.scrollIntoView({ block: "center", behavior: scrollBehavior() })
  }
  createEffect(query, (q) => untrack(() => paint(q, 0)))
  const step = (by: number) => paint(query(), at() + by)
  onCleanup(() => {
    CSS.highlights.delete("tds-find")
    CSS.highlights.delete("tds-find-on")
  })
  queueMicrotask(() => input?.focus())
  return (
    <div class="flex h-control-sm min-w-0 items-center gap-1 rounded-md bg-input pr-0.5 pl-2 shadow-card" role="search">
      <span class="text-muted-foreground-2">
        <Icon name="magnifying-glass" size="menu" />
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
      <span class={"text-xs whitespace-nowrap tabular-nums " + (query().trim() && count() === 0 ? "text-destructive" : "text-muted-foreground-2")}>
        <TextMorph value={!query().trim() ? "" : count() ? `${at() + 1} of ${count()}` : "No matches"} mode="calm" />
      </span>
      <IconButton size="icon-xs" tip={false} label="Previous match" disabled={count() === 0} onClick={() => step(-1)}>
        <Icon name="caret-up" size="chip" />
      </IconButton>
      <IconButton size="icon-xs" tip={false} label="Next match" disabled={count() === 0} onClick={() => step(1)}>
        <Icon name="caret-down" size="chip" />
      </IconButton>
      <IconButton size="icon-xs" tip={false} label="Close search" onClick={() => props.onClose()}>
        <Icon name="x" size="chip" />
      </IconButton>
    </div>
  )
}

/** Slides under the header when the socket drops, then turns green with "Back online" for a moment (px4 setOffline). It says offline only when the browser is; a dropped socket on a live network is reconnecting. */
function OfflineBanner() {
  const [shown, setShown] = createSignal<"off" | "on" | "ok">("off")
  const [online, setOnline] = createSignal(navigator.onLine)
  const network = () => setOnline(navigator.onLine)
  addEventListener("online", network)
  addEventListener("offline", network)
  let seen = untrack(() => app.connection) === "open"
  let timer: ReturnType<typeof setTimeout> | undefined
  let grace: (() => void) | undefined
  /** Offline shows at once. A dropped socket on a live network shows only after reconnect-grace of visible time, so a quick silent reconnect (often after the tab comes back) never flashes the banner. */
  const dropped = () => {
    clearTimeout(timer)
    grace?.()
    if (!navigator.onLine) return setShown("on")
    grace = visibleTimeout(behavior.reconnectGraceMs, () => untrack(() => app.connection) !== "open" && setShown("on"))
  }
  addEventListener("offline", dropped)
  onCleanup(() => (clearTimeout(timer), grace?.(), removeEventListener("offline", dropped), removeEventListener("online", network), removeEventListener("offline", network)))
  createEffect(
    () => app.connection,
    (connection) => {
      if (connection === "open") {
        grace?.()
        if (untrack(shown) === "on") {
          clearTimeout(timer)
          setShown("ok")
          timer = setTimeout(() => setShown("off"), behavior.backOnlineMs)
        }
        seen = true
        return
      }
      if ((seen || !navigator.onLine) && connection !== "unauthorized") dropped()
    },
  )
  return (
    <Banner state={shown()} icon={shown() === "ok" ? "check" : online() ? "arrow-clockwise" : "wifi-slash"}>
      <TextMorph value={shown() === "ok" ? "Back online" : online() ? "Reconnecting…" : "You’re offline. Messages and files wait, and send when you’re back."} mode="calm" />
    </Banner>
  )
}
