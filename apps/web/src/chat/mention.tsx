import { createSignal, Match, onCleanup, Show, Switch, untrack } from "solid-js"
import { Portal, type JSX } from "@solidjs/web"
import type { IconName } from "@tock/ui/icon"
import { animate } from "@tock/ui/motion"
import { tokens } from "@tock/tokens"
import { fileParts, formatMention, type MentionKind } from "@tock/protocol"
import { app, plainText, titleOf } from "../state/app"
import { fileUrl, isImage } from "./attachments"
import { describe, fileMeta, kindOf } from "./files"
import { brokenFavicon, fadeFavicon, iconUrl, linkPreview, shortUrl, webHost } from "./link"

/**
 * Chips and tokens (TDS ChipSystem, Keyur's prototype): one shape for everything you can drop into a message that
 * stands for something bigger. 20px tall on a 20px line, a 14px lead slot, the kind's hue at 14% (22% on hover, 34%
 * selected for delete). On the wire every chip is plain text (@protocol mentions.ts), so the editor and the bubbles
 * rebuild the same chip from the same text.
 */
export type Look = MentionKind | "image" | "code" | "link"

export type Lead =
  | { readonly type: "avatar"; readonly text: string }
  | { readonly type: "icon"; readonly icon: IconName }
  | { readonly type: "slash" }
  | { readonly type: "thumb"; readonly src: string }
  | { readonly type: "mark"; readonly icon: IconName }
  | { readonly type: "favicon"; readonly host: string }
  | { readonly type: "none" }

export interface View {
  readonly look: Look
  readonly label: string
  readonly lead: Lead
  readonly gone?: boolean
  /** What the hover card reads: the mention's kind and value (or the code text, or the href). */
  readonly kind: MentionKind | "code" | "link"
  readonly value: string
}

/** Connected apps Tock knows by name: the mark they lead with and where Open goes. */
export const APPS: Record<string, { label: string; icon: IconName; href: string; note: string }> = {
  github: { label: "GitHub", icon: "github-logo", href: "https://github.com", note: "Can read repositories and open pull requests." },
  notion: { label: "Notion", icon: "notion-logo", href: "https://www.notion.so", note: "Can read and write pages you share with Tock." },
  drive: { label: "Google Drive", icon: "google-drive-logo", href: "https://drive.google.com", note: "Can read the files you pick." },
}

/** Helpers on the crew. toast is the one every chat has. */
export const HELPERS: Record<string, { label: string; note: string }> = {
  toast: { label: "toast", note: "Your agent, in every chat" },
}

export interface SkillInfo {
  readonly name: string
  readonly description: string
}

const [skills, setSkills] = createSignal<readonly SkillInfo[] | undefined>(undefined)
let skillsLoading = false
const loadSkills = () => {
  skillsLoading = true
  void fetch("/api/skills")
    .then((response) => (response.ok ? (response.json() as Promise<{ skills: SkillInfo[] }>) : { skills: [] }))
    .catch(() => ({ skills: [] }))
    .then((body) => setSkills(() => body.skills.map((skill) => ({ name: skill.name, description: skill.description }))))
    .finally(() => (skillsLoading = false))
}

/** Installed skills, fetched on first use (the / menu, skill chips and their cards share it). */
export function skillList(): readonly SkillInfo[] {
  if (skills() === undefined && !skillsLoading) loadSkills()
  return skills() ?? []
}
export const skillsLoaded = () => skills() !== undefined

const initials = (name: string) => name.split(/\s+/).map((part) => Array.from(part)[0] ?? "").join("").slice(0, 2)

/** "Fri 9:00" for a date mention, or the value when it isn't one. */
export function dateLabel(value: string) {
  const at = new Date(value)
  if (Number.isNaN(at.getTime())) return value
  return `${at.toLocaleDateString("en-US", { weekday: "short" })} ${at.getHours()}:${String(at.getMinutes()).padStart(2, "0")}`
}

/** What a mention looks like, from its kind and value: its label, its lead, and whether what it names is gone. */
export function viewOf(kind: MentionKind | "code" | "link", value: string): View {
  switch (kind) {
    case "helper":
      return { look: kind, kind, value, label: HELPERS[value]?.label ?? value, lead: { type: "avatar", text: initials(HELPERS[value]?.label ?? value).toUpperCase() } }
    case "person":
      return { look: kind, kind, value, label: value, lead: { type: "avatar", text: initials(value).toUpperCase() } }
    case "channel": {
      const session = app.sessions.find((entry) => entry.id === value)
      return { look: kind, kind, value, label: session ? titleOf(session) : "Deleted chat", lead: { type: "icon", icon: "hash" }, gone: !session && app.sessions.length > 0 }
    }
    case "task":
      return { look: kind, kind, value, label: value, lead: { type: "icon", icon: "check-circle" } }
    case "skill":
      return { look: kind, kind, value, label: value, lead: { type: "slash" }, gone: skillsLoaded() && !skillList().some((skill) => skill.name === value) }
    case "file": {
      const { id, name } = fileParts(value)
      const gone = fileMeta(id, name)?.state === "missing"
      if (isImage(name)) return { look: "image", kind, value, label: name, lead: { type: "thumb", src: fileUrl(id) }, gone }
      return { look: kind, kind, value, label: name, lead: { type: "icon", icon: "file" }, gone }
    }
    case "folder":
      return { look: kind, kind, value, label: value, lead: { type: "icon", icon: "folder-simple" } }
    case "app":
      return { look: kind, kind, value, label: APPS[value]?.label ?? value, lead: { type: "mark", icon: APPS[value]?.icon ?? "plug" } }
    case "date":
      return { look: kind, kind, value, label: dateLabel(value), lead: { type: "icon", icon: "clock" } }
    case "code":
      return { look: kind, kind, value, label: value, lead: { type: "none" } }
    case "link":
      return { look: kind, kind, value, label: shortUrl(value), lead: { type: "favicon", host: (webHost(value) ?? "").replace(/^www\./, "") } }
  }
}

/** The text a chip is sent as. */
export const wireOf = (view: Pick<View, "kind" | "value">) => (view.kind === "link" || view.kind === "code" ? (view.kind === "code" ? `\`${view.value}\`` : view.value) : formatMention(view.kind, view.value))

const failedIcons = new Set<string>()

function LeadSlot(props: { lead: Lead }) {
  return (
    <Switch>
      <Match when={props.lead.type === "avatar" && props.lead}>{(lead) => <span class="tds-mention-slot tds-mention-avatar" aria-hidden="true">{(lead() as { text: string }).text}</span>}</Match>
      <Match when={props.lead.type === "thumb" && props.lead}>{(lead) => <img class="tds-mention-slot tds-mention-thumb" src={(lead() as { src: string }).src} alt="" draggable={false} decoding="async" />}</Match>
      <Match when={props.lead.type === "slash"}><span class="tds-mention-slot tds-mention-slash" aria-hidden="true">/</span></Match>
      <Match when={props.lead.type === "favicon" && props.lead}>
        {(lead) => (
          <span class="tds-mention-slot tds-mention-favicon" aria-hidden="true">
            <svg class="tds-icon tds-link-fav-glyph"><use href="#i-globe" /></svg>
            <Show when={!failedIcons.has((lead() as { host: string }).host)}>
              <img src={iconUrl((lead() as { host: string }).host)} alt="" decoding="async" draggable={false} onLoad={(event) => fadeFavicon(event.currentTarget)} onError={(event) => (failedIcons.add((untrack(lead) as { host: string }).host), brokenFavicon(event.currentTarget, (untrack(lead) as { host: string }).host))} />
            </Show>
          </span>
        )}
      </Match>
      <Match when={(props.lead.type === "icon" || props.lead.type === "mark") && props.lead}>
        {(lead) => (
          <span class="tds-mention-slot" data-lead={(lead() as { type: string }).type} aria-hidden="true">
            <svg class="tds-icon tds-mention-icon"><use href={`#i-${(lead() as { icon: string }).icon}`} /></svg>
          </span>
        )}
      </Match>
    </Switch>
  )
}

/** One chip, every kind. A link is words, not a pill: favicon and a dotted underline. */
export function MentionChip(props: { view: View; class?: string; title?: string; card?: false }) {
  const attrs = () => ({
    class: `${props.view.look === "link" ? "tds-mention-link" : "tds-mention"} ${props.class ?? ""}`,
    "data-mention": props.card === false ? undefined : "",
    "data-k": props.view.look,
    "data-kind": props.view.kind,
    "data-value": props.view.value,
    "data-gone": props.view.gone ? "" : undefined,
    title: props.title,
  })
  return (
    <Switch fallback={<span {...attrs()}><LeadSlot lead={props.view.lead} /><span class="tds-mention-label">{props.view.label}</span></span>}>
      <Match when={props.view.look === "code"}><code {...attrs()}>{props.view.label}</code></Match>
      <Match when={props.view.look === "link"}>
        <a {...attrs()} data-link="web" data-shape="chip" href={props.view.value} target="_blank" rel="noopener noreferrer"><LeadSlot lead={props.view.lead} /><span class="tds-mention-label">{props.view.label}</span></a>
      </Match>
      <Match when={props.view.kind === "channel" && !props.view.gone}>
        <a {...attrs()} href={`/t/${props.view.value}`}><LeadSlot lead={props.view.lead} /><span class="tds-mention-label">{props.view.label}</span></a>
      </Match>
    </Switch>
  )
}

/** A mention in a sent bubble, rebuilt from its wire text and kept current (a renamed chat renames its chip). */
export function Mention(props: { kind: MentionKind | "code" | "link"; value: string }) {
  return <MentionChip view={viewOf(props.kind, props.value)} />
}

/**
 * The ProseMirror spec of a chip in the editor: the same markup as MentionChip, built once when the node renders. The
 * label is stored on the node so a draft restores without waiting for any list.
 */
export function mentionSpec(kind: MentionKind | "link", value: string, label: string): [string, Record<string, string>, ...unknown[]] {
  const view = viewOf(kind, value)
  const svg = "http://www.w3.org/2000/svg svg"
  const lead = view.lead
  const slot =
    lead.type === "avatar" ? ["span", { class: "tds-mention-slot tds-mention-avatar", "aria-hidden": "true" }, lead.text]
    : lead.type === "thumb" ? ["img", { class: "tds-mention-slot tds-mention-thumb", src: lead.src, alt: "", draggable: "false" }]
    : lead.type === "slash" ? ["span", { class: "tds-mention-slot tds-mention-slash", "aria-hidden": "true" }, "/"]
    : lead.type === "favicon" ? ["span", { class: "tds-mention-slot tds-mention-favicon", "aria-hidden": "true" }, [svg, { class: "tds-icon tds-link-fav-glyph" }, ["use", { href: "#i-globe" }]], ["img", { src: iconUrl(lead.host), alt: "", draggable: "false", decoding: "async" }]]
    : lead.type === "icon" || lead.type === "mark" ? ["span", { class: "tds-mention-slot", "data-lead": lead.type, "aria-hidden": "true" }, [svg, { class: "tds-icon tds-mention-icon" }, ["use", { href: `#i-${lead.icon}` }]]]
    : null
  const attrs = { class: kind === "link" ? "tds-mention-link" : "tds-mention", "data-mention": "", "data-k": view.look, "data-kind": kind, "data-value": value, contenteditable: "false", ...(view.gone ? { "data-gone": "" } : {}) }
  return ["span", attrs, ...(slot ? [slot] : []), ["span", { class: "tds-mention-label" }, label || view.label]]
}

/** The hover card's content for a mention: what it is, one line of where or when, a peek inside, and the one action you would take. */
interface Card {
  readonly title: string
  readonly sub: string
  readonly body?: JSX.Element
  readonly pre?: string
  readonly action?: { readonly label: string; readonly run: () => void }
}

const firstLines = new Map<string, () => string | undefined>()
/** The first lines of a text file, fetched once per file for its card. */
function headOf(id: string): string | undefined {
  let read = firstLines.get(id)
  if (!read) {
    const [get, set] = createSignal<string | undefined>(undefined)
    void fetch(fileUrl(id))
      .then((response) => (response.ok ? response.text() : ""))
      .catch(() => "")
      .then((text) => set(() => text.split("\n").slice(0, tokens.limit["mention-card-lines"]).join("\n")))
    firstLines.set(id, get)
    read = get
  }
  return read()
}

const open = (href: string) => void window.open(href, "_blank", "noopener,noreferrer")
const go = (path: string) => (history.pushState(null, "", path), dispatchEvent(new PopStateEvent("popstate")))
const copy = (text: string) => void navigator.clipboard?.writeText(text)

function cardOf(view: View): Card {
  switch (view.kind) {
    case "helper":
      return { title: view.label, sub: `Helper · ${HELPERS[view.value]?.note ?? "on your crew"}`, body: <><span class="tds-mention-orb" />Ready. Mention it in any chat.</>, action: { label: "Ask", run: () => go("/") } }
    case "person":
      return { title: view.label, sub: "Person" }
    case "channel": {
      const session = app.sessions.find((entry) => entry.id === view.value)
      if (!session) return { title: view.label, sub: "Channel · removed", body: "This chat was deleted or isn’t on this device yet." }
      const count = (session as { messageCount?: number }).messageCount
      return { title: `#${view.label}`, sub: `Channel${count ? ` · ${count} messages` : ""}`, body: plainText((session as { preview?: string }).preview ?? "") || undefined, action: { label: "Open", run: () => go(`/t/${view.value}`) } }
    }
    case "task":
      return { title: view.label, sub: "Task" }
    case "skill": {
      const skill = skillList().find((entry) => entry.name === view.value)
      return { title: `/${view.value}`, sub: skill ? "Skill" : "Skill · not installed", body: skill?.description || undefined, action: { label: "Copy", run: () => copy(`/${view.value} `) } }
    }
    case "file": {
      const { id, name } = fileParts(view.value)
      const meta = fileMeta(id, name)
      if (meta?.state === "missing") return { title: name, sub: "File · removed", body: "It was deleted. The mention stays readable." }
      const sub = ["File", describe(meta)].filter(Boolean).join(" · ")
      if (isImage(name)) return { title: name, sub: sub.replace(/^File/, "Image"), body: <img class="tds-mention-card-image" src={fileUrl(id)} alt="" />, action: { label: "Open", run: () => open(fileUrl(id)) } }
      return { title: name, sub, pre: kindOf(name) === "text" ? headOf(id) : undefined, action: { label: "Open", run: () => open(fileUrl(id)) } }
    }
    case "folder":
      return { title: view.value, sub: "Folder" }
    case "app": {
      const known = APPS[view.value]
      return { title: view.label, sub: known ? "App · connected" : "App", body: known?.note, action: known ? { label: "Open", run: () => open(known.href) } : undefined }
    }
    case "date":
      return { title: new Date(view.value).toLocaleString("en-US", { weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" }), sub: "Date", body: "Tock holds anything you schedule against it." }
    case "code":
      return { title: view.value, sub: "Code", action: { label: "Copy", run: () => copy(view.value) } }
    case "link": {
      const preview = linkPreview(view.value)
      const host = (webHost(view.value) ?? "").replace(/^www\./, "")
      return { title: preview?.title ?? host, sub: `${preview?.site ?? host} · link`, body: view.value, action: { label: "Open", run: () => open(view.value) } }
    }
  }
}

const M = tokens.motion.mention

interface Opened {
  readonly anchor: HTMLElement
  readonly kind: View["kind"]
  readonly value: string
}

/**
 * One hover card for every chip, found by delegation ([data-mention]). It opens after a rest (motion.mention.open) so sweeping across
 * text never flashes it; once one is open the next chip opens at once; you can move into the card, and it stays a beat (grace)
 * after you leave. A press, a key or a scroll closes it.
 */
export function MentionCards() {
  const [opened, setOpened] = createSignal<Opened | null>(null)
  const [place, setPlace] = createSignal({ x: 0, y: 0, below: false, origin: 0 })
  const [height, setHeight] = createSignal(0)
  const [placed, setPlaced] = createSignal(false)
  let card: HTMLDivElement | undefined
  let openTimer = 0
  let closeTimer = 0
  const read = (el: HTMLElement): Opened => ({ anchor: el, kind: el.dataset.kind as View["kind"], value: el.dataset.value ?? "" })
  const show = (el: HTMLElement, instant: boolean) => {
    const was = untrack(opened)
    if (!was) setPlaced(false)
    setOpened(read(el))
    requestAnimationFrame(() => {
      if (!card) return
      const box = el.getBoundingClientRect()
      const edge = tokens.size["card-edge"]
      const w = card.offsetWidth
      const h = card.offsetHeight
      const x = Math.max(edge, Math.min(innerWidth - w - edge, box.left + box.width / 2 - w / 2))
      const below = box.top - h - tokens.size["menu-offset"] < edge
      setHeight(innerHeight)
      setPlaced(true)
      setPlace({ x, y: below ? box.bottom + tokens.size["menu-offset"] : box.top - tokens.size["menu-offset"], below, origin: box.left + box.width / 2 - x })
      if (!was && !instant) animate(card, [{ opacity: 0, scale: tokens.motion.enter.card.scale, translate: `0 ${tokens.space[3]}px` }, { opacity: 1, scale: 1, translate: "0 0" }], { duration: tokens.motion.duration["mention-card-in"], easing: tokens.motion.curve.out })
    })
  }
  const hide = () => setOpened(null)
  const over = (event: PointerEvent) => {
    const target = event.target instanceof Element ? event.target : null
    if (!target) return
    if (card?.contains(target)) return clearTimeout(closeTimer)
    const chip = target.closest<HTMLElement>("[data-mention]")
    if (!chip || event.pointerType === "touch") return
    clearTimeout(closeTimer)
    clearTimeout(openTimer)
    const now = untrack(opened)
    if (now?.anchor === chip) return
    if (now) return show(chip, true)
    openTimer = window.setTimeout(() => show(chip, false), M.open)
  }
  const out = (event: PointerEvent) => {
    const target = event.target instanceof Element ? event.target : null
    if (!target?.closest("[data-mention]") && !card?.contains(target)) return
    const into = event.relatedTarget instanceof Element ? event.relatedTarget : null
    if (into && (card?.contains(into) || into.closest("[data-mention]") === untrack(opened)?.anchor)) return
    clearTimeout(openTimer)
    clearTimeout(closeTimer)
    closeTimer = window.setTimeout(hide, M.grace)
  }
  const dismiss = (event: Event) => {
    if (event instanceof PointerEvent && card?.contains(event.target as Node)) return
    clearTimeout(openTimer)
    if (untrack(opened)) hide()
  }
  document.addEventListener("pointerover", over, true)
  document.addEventListener("pointerout", out, true)
  document.addEventListener("pointerdown", dismiss, true)
  document.addEventListener("keydown", dismiss, true)
  document.addEventListener("scroll", dismiss, true)
  onCleanup(() => {
    clearTimeout(openTimer)
    clearTimeout(closeTimer)
    document.removeEventListener("pointerover", over, true)
    document.removeEventListener("pointerout", out, true)
    document.removeEventListener("pointerdown", dismiss, true)
    document.removeEventListener("keydown", dismiss, true)
    document.removeEventListener("scroll", dismiss, true)
  })
  return (
    <Show when={opened()}>
      {(now) => {
        const view = () => viewOf(now().kind, now().value)
        const content = () => cardOf(view())
        return (
          <Portal>
            <div
              ref={card}
              class="tds-mention-card tds-over"
              role="tooltip"
              data-k={view().look}
              data-below={place().below ? "" : undefined}
              style={{ left: `${place().x}px`, top: place().below ? `${place().y}px` : undefined, bottom: place().below ? undefined : `${height() - place().y}px`, visibility: placed() ? undefined : "hidden", "--origin": `${place().origin}px` }}
            >
              <div class="tds-mention-card-head">
                <span class="tds-mention-card-icon" data-round={view().lead.type === "avatar" ? "" : undefined}>
                  <Show when={view().lead.type === "avatar"} fallback={<LeadSlot lead={view().lead.type === "none" ? { type: "icon", icon: "code" } : view().lead.type === "thumb" ? { type: "icon", icon: "image" } : view().lead} />}>
                    {(view().lead as { text: string }).text}
                  </Show>
                </span>
                <span class="tds-mention-card-names">
                  <b class="tds-mention-card-title">{content().title}</b>
                  <small class="tds-mention-card-sub">{content().sub}</small>
                </span>
              </div>
              <Show when={content().body}>{(body) => <div class="tds-mention-card-body">{body()}</div>}</Show>
              <Show when={content().pre}>{(pre) => <pre class="tds-mention-card-pre">{pre()}</pre>}</Show>
              <Show when={content().action}>
                {(action) => (
                  <div class="tds-mention-card-actions">
                    <button type="button" class="tds-mention-card-action" onClick={() => (untrack(action).run(), hide())}>
                      {action().label} <kbd>↵</kbd>
                    </button>
                  </div>
                )}
              </Show>
            </div>
          </Portal>
        )
      }}
    </Show>
  )
}

/** Lists for the composer's menu, grouped as the prototype: @ helpers, people, files, apps; # channels, tasks; / skills. */
export const GROUP_NAMES: Record<string, string> = { helper: "Helpers", person: "People", file: "Files", folder: "Folders", app: "Apps", channel: "Channels", task: "Tasks", skill: "Skills" }

export function LeadOnly(props: { view: View }) {
  return (
    <span class="tds-mention tds-mention-lead" data-k={props.view.look}>
      <LeadSlot lead={props.view.lead} />
    </span>
  )
}
