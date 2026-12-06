import { loadPierreIcons, PierreEntryIcon, pierreIcons } from "~/components/chat/PierreEntryIcon"
import { cn } from "~/lib/utils"
import { createSignal, Match, Show, Switch, untrack } from "solid-js"
import { useNavigate } from "@solidjs/router"
import { Tooltip, TooltipLabel, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip"
import { chipLead, contextChipClass, contextChipLabelClass, contextChipStateClass, documentChipKind, type ContextChipKind } from "~/components/chat/context-chip"
import type { IconName } from "~/components/ui/icon"
import { fileParts, formatMention, type MentionKind } from "@tock/protocol"
import { app, titleOf } from "../state/app"
import { fileUrl, isImage, isVideo } from "./attachments"
import { fileMeta, openFile } from "./files"
import { formatAttachmentSize, middleTruncateAttachmentName } from "@tock/client/chat/attachmentFormat"
import { Icon } from "~/components/ui/icon"
import { Pressable } from "~/components/ui/button"
import { brokenFavicon, fadeFavicon, iconUrl, shortUrl, webHost } from "./link"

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
  | { readonly type: "pierre"; readonly path: string }
  | { readonly type: "none" }

export interface View {
  readonly look: Look
  readonly label: string
  readonly lead: Lead
  readonly gone?: boolean
  /** What the tooltip reads: the mention's kind and value (or the code text, or the href). */
  readonly kind: MentionKind | "code" | "link"
  readonly value: string
}

/** Connected apps Tock knows by name: the mark they lead with and where Open goes. */
export const APPS: Record<string, { label: string; icon: IconName; href: string; note: string }> = {
  github: { label: "GitHub", icon: "github-logo", href: "https://github.com", note: "Can read repositories and open pull requests." },
  notion: { label: "Notion", icon: "notion-logo", href: "https://www.notion.so", note: "Can read and write pages you share with Tock." },
  drive: { label: "Google Drive", icon: "google-drive-logo", href: "https://drive.google.com", note: "Can read the files you pick." },
}

/** Helpers on the crew. Claude is the one every chat has. */
export const HELPERS: Record<string, { label: string; note: string }> = {
  claude: { label: "Claude", note: "Your agent, in every chat" },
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
      const pending = id.startsWith("pending:")
      const gone = !pending && fileMeta(id)?.state === "missing"
      const preview = uploadedFilePreviews.get(id)
      if (isImage(name)) return { look: "image", kind, value, label: name, lead: { type: "thumb", src: preview ?? fileUrl(id) }, gone }
      return { look: kind, kind, value, label: name, lead: { type: "pierre", path: name }, gone }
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

/**
 * The words a chip's tooltip shows, as t3code does: the shared text tooltip (TooltipLabel) with what the
 * chip can't fit (a full address, a file's whole name, a skill's description). Nothing when the label already says it all.
 */
export function tipOf(view: Pick<View, "kind" | "value" | "label" | "gone">): string | undefined {
  if (view.gone) return `${view.label} is gone`
  switch (view.kind) {
    case "link": return view.value
    case "helper": return HELPERS[view.value]?.note
    case "app": return APPS[view.value]?.note
    case "skill": return skillList().find((skill) => skill.name === view.value)?.description || undefined
    case "date": return new Date(view.value).toLocaleString()
    case "code": return undefined
    case "file": {
      const id = view.value.split("/", 1)[0]
      const hit = id && !id.startsWith("pending:") ? fileMeta(id) : undefined
      if (!hit?.size) return view.label
      return `${view.label}\n${formatAttachmentSize(hit.size)}`
    }
    default: return view.label
  }
}

/** The text a chip is sent as. */
export const wireOf = (view: Pick<View, "kind" | "value">) => (view.kind === "link" || view.kind === "code" ? (view.kind === "code" ? `\`${view.value}\`` : view.value) : formatMention(view.kind, view.value))

const failedIcons = new Set<string>()

function LeadSlot(props: { lead: Lead }) {
  return (
    <Switch>
      <Match when={props.lead.type === "avatar" && props.lead}>{(lead) => <span class={cn(chipLead.slot, chipLead.avatar)} aria-hidden="true">{(lead() as { text: string }).text}</span>}</Match>
      <Match when={props.lead.type === "thumb" && props.lead}>{(lead) => <img class={cn(chipLead.slot, chipLead.thumb)} src={(lead() as { src: string }).src} alt="" draggable={false} decoding="async" />}</Match>
      <Match when={props.lead.type === "slash"}><span class={cn(chipLead.slot, chipLead.slash)} aria-hidden="true">/</span></Match>
      <Match when={props.lead.type === "favicon" && props.lead}>
        {(lead) => (
          <span class={cn(chipLead.slot, chipLead.favicon)} aria-hidden="true">
            <svg class="pointer-events-none block shrink-0 overflow-visible fill-current" data-fav-glyph=""><use href="#i-globe" /></svg>
            <Show when={!failedIcons.has((lead() as { host: string }).host)}>
              <img src={iconUrl((lead() as { host: string }).host)} alt="" decoding="async" draggable={false} onLoad={(event) => fadeFavicon(event.currentTarget)} onError={(event) => (failedIcons.add((untrack(lead) as { host: string }).host), brokenFavicon(event.currentTarget, (untrack(lead) as { host: string }).host))} />
            </Show>
          </span>
        )}
      </Match>
      <Match when={props.lead.type === "pierre" && props.lead}>
        {(lead) => (
          <span class={chipLead.slot} data-lead="pierre" aria-hidden="true">
            <PierreEntryIcon pathValue={(lead() as { path: string }).path} class="size-[1em]" />
          </span>
        )}
      </Match>
      <Match when={(props.lead.type === "icon" || props.lead.type === "mark") && props.lead}>
        {(lead) => (
          <span class={chipLead.slot} data-lead={(lead() as { type: string }).type} aria-hidden="true">
            <svg class="pointer-events-none block shrink-0 overflow-visible fill-current"><use href={`#i-${(lead() as { icon: string }).icon}`} /></svg>
          </span>
        )}
      </Match>
    </Switch>
  )
}

/**
 * t3code's ContextChip kind for each of Tock's chips: a file by its type (an office file takes its document hue), a chat
 * as a thread, a skill, a helper as the agent it names (t3code's model chip), people, apps and dates as mentions.
 */
export const chipKind = (view: Pick<View, "kind" | "label">): ContextChipKind => {
  switch (view.kind) {
    case "file":
      return documentChipKind(view.label) ?? (isImage(view.label) ? "image" : "file")
    case "folder":
      return "file"
    case "channel":
    case "task":
      return "thread"
    case "skill":
      return "skill"
    case "helper":
      return "model"
    case "link":
    case "code":
      return "neutral"
    default:
      return "mention"
  }
}

const MAX_UPLOADED_FILE_CACHE = 256
const uploadedFileSizes = new Map<string, number>()
const uploadedFilePreviews = new Map<string, string>()

export const rememberFileSize = (id: string, size: number, preview?: string | null) => {
  if (!id) return
  if (size > 0) {
    if (uploadedFileSizes.size >= MAX_UPLOADED_FILE_CACHE && !uploadedFileSizes.has(id)) {
      const oldest = uploadedFileSizes.keys().next().value
      if (oldest !== undefined) uploadedFileSizes.delete(oldest)
    }
    uploadedFileSizes.set(id, size)
  }
  if (preview) {
    if (uploadedFilePreviews.size >= MAX_UPLOADED_FILE_CACHE && !uploadedFilePreviews.has(id)) {
      const oldest = uploadedFilePreviews.keys().next().value
      if (oldest !== undefined) uploadedFilePreviews.delete(oldest)
    }
    uploadedFilePreviews.set(id, preview)
  }
}

/** A file chip's size as t3code writes it (formatAttachmentSize), from the upload that made it or the file itself. */
const fileSizeLabel = (view: Pick<View, "kind" | "value" | "label" | "gone">): string | undefined => {
  if (view.gone || view.kind !== "file") return undefined
  const id = view.value.split("/", 1)[0]
  const bytes = (id ? uploadedFileSizes.get(id) : undefined) ?? (id && !id.startsWith("pending:") ? fileMeta(id)?.size : undefined)
  return bytes ? formatAttachmentSize(bytes) : undefined
}

/** t3code:components/contextChipParts.tsx ImageChipButton/FileChipContent's label: the middle-truncated name, then its size and suffix in text-3xs. */
const FILE_CHIP_LABEL_CLASS = "flex items-baseline gap-[0.33em]"
const FILE_CHIP_NAME_CLASS = "min-w-0 max-w-72 overflow-x-clip text-ellipsis whitespace-nowrap"
const FILE_CHIP_SIZE_CLASS = "shrink-0 text-3xs text-current"

function FileChipLabel(props: { name: string; size: string | undefined; suffix?: string | null }) {
  return (
    <span class={cn(contextChipLabelClass, FILE_CHIP_LABEL_CLASS)} data-slot="context-chip-label">
      <span class={FILE_CHIP_NAME_CLASS}>{middleTruncateAttachmentName(props.name)}</span>
      <Show when={props.size}>{(size) => <span class={FILE_CHIP_SIZE_CLASS}>{size()}</span>}</Show>
      <Show when={props.suffix}>{(suffix) => <span class="text-3xs text-current">{suffix()}</span>}</Show>
    </span>
  )
}

/**
 * A file chip in a sent message, t3code's UserMessageContextChips image and file renderers
 * (t3code:components/chat/UserMessageContextChips.tsx:365-430 over contextChipParts.tsx ImageChipButton and FileChip): a
 * button that opens the picture in the lightbox, or the file in its preview (a video in the player); "Sending…" and
 * disabled while the message has not landed; unresolved once the file is gone.
 */
function FileMentionChip(props: { view: View; class?: string }) {
  const parts = () => fileParts(props.view.value)
  const sending = () => parts().id.startsWith("pending:")
  const image = () => isImage(parts().name)
  const video = () => isVideo(parts().name)
  const size = () => (sending() ? "Sending…" : (fileSizeLabel(props.view) ?? ""))
  const attrs = (kind: ContextChipKind) => ({
    class: contextChipClass(kind, contextChipStateClass + (props.class ? " " + props.class : "")),
    "data-slot": "context-chip",
    "data-state": props.view.gone ? "unresolved" : undefined,
    "data-context-unresolved": props.view.gone ? "true" : undefined,
    "data-mention": "",
    "data-k": props.view.look,
    "data-kind": props.view.kind,
    "data-value": props.view.value,
    "data-label": parts().name,
    disabled: sending() && !(video() && uploadedFilePreviews.has(parts().id)),
    onClick: (event: MouseEvent) => openFile(parts(), event.currentTarget as HTMLElement),
  })
  return (
    <Show
      when={image() && !props.view.gone}
      fallback={
        <TooltipLabel
          label={`${parts().name}\n${size()}`}
          class="pointer-events-auto whitespace-pre-wrap"
          render={(trigger) => (
            <Pressable {...trigger} {...attrs(video() ? "video" : (documentChipKind(parts().name) ?? "file"))} aria-label={`${video() ? "Video" : "File"} attachment, ${parts().name}, ${size()}`}>
              <Switch fallback={<PierreEntryIcon pathValue={parts().name} kind="file" />}>
                <Match when={props.view.gone}>
                  <Icon name="circle-dashed" />
                </Match>
                <Match when={video()}>
                  <Icon name="film-strip" />
                </Match>
              </Switch>
              <FileChipLabel name={parts().name} size={size()} />
            </Pressable>
          )}
        />
      }
    >
      <Pressable {...attrs("image")} aria-label={`Image attachment, ${parts().name}, ${size()}`}>
        <Show when={props.view.lead.type === "thumb" && props.view.lead} fallback={<Icon name="image" />}>
          {(lead) => <img src={(lead() as { src: string }).src} alt="" class="size-[1em] shrink-0 self-center rounded-xs object-cover" />}
        </Show>
        <FileChipLabel name={parts().name} size={size()} />
      </Pressable>
    </Show>
  )
}

/** One chip, every kind, as t3code's ContextChip: its glyph and label in the chip's ink; a gone target is unresolved. */
export function MentionChip(props: { view: View; class?: string; title?: string; card?: false; kind?: ContextChipKind }) {
  const navigate = useNavigate()
  const attrs = () => ({
    class: contextChipClass(props.kind ?? chipKind(props.view), contextChipStateClass + " " + chipLead.selected + (props.class ? " " + props.class : "")),
    "data-slot": "context-chip",
    "data-state": props.view.gone ? "unresolved" : undefined,
    "data-mention": props.card === false ? undefined : "",
    "data-k": props.view.look,
    "data-kind": props.view.kind,
    "data-value": props.view.value,
    "data-gone": props.view.gone ? "" : undefined,
  })
  const chip = () => (
    <Switch
      fallback={
        <span {...attrs()}>
          <LeadSlot lead={props.view.lead} />
          <span class={contextChipLabelClass} data-slot="context-chip-label">{props.view.label}</span>
        </span>
      }
    >
      <Match when={props.view.look === "code"}><code>{props.view.label}</code></Match>
      <Match when={props.view.look === "link"}>
        <a {...attrs()} data-link="web" data-shape="chip" href={props.view.value} target="_blank" rel="noopener noreferrer"><LeadSlot lead={props.view.lead} /><span class={contextChipLabelClass} data-slot="context-chip-label">{props.view.label}</span></a>
      </Match>
      <Match when={props.view.kind === "channel" && !props.view.gone}>
        <a
          {...attrs()}
          href={`/t/${props.view.value}`}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
            e.preventDefault()
            navigate(`/t/${props.view.value}`)
          }}
        >
          <LeadSlot lead={props.view.lead} />
          <span class={contextChipLabelClass} data-slot="context-chip-label">{props.view.label}</span>
        </a>
      </Match>
    </Switch>
  )
  const tip = () => props.title ?? tipOf(props.view)
  return (
    <Switch fallback={chip()}>
      <Match when={props.view.kind === "file" && props.card !== false}>
        <FileMentionChip view={props.view} class={props.class} />
      </Match>
      <Match when={props.card !== false && props.view.kind === "channel" && !props.view.gone}>
        <Tooltip closeOnPress={false}>
          <TooltipTrigger render={(trigger) => <span {...(trigger as object)}>{chip()}</span>} />
          <TooltipPopup variant="glass" class="max-w-80 text-left whitespace-normal">
            <div class="flex min-w-0 max-w-80 flex-col gap-2 px-1 py-2">
              <div class="min-w-0 truncate text-caption leading-tight font-medium text-primary">{props.view.label}</div>
            </div>
          </TooltipPopup>
        </Tooltip>
      </Match>
      {/* t3code's file and link chips take the app's one shared tooltip (shared-tooltip.tsx): 600 ms rest, 100 ms to
          travel into it, at once again right after another closed, and closed by a scroll. */}
      <Match when={tip()}>{(label) => <TooltipLabel label={label()} class="pointer-events-auto whitespace-pre-wrap" render={(trigger) => <span {...trigger}>{chip()}</span>} />}</Match>
    </Switch>
  )
}

/** A mention in a sent bubble, rebuilt from its wire text and kept current (a renamed chat renames its chip). */
export function Mention(props: { kind: MentionKind | "code" | "link"; value: string }) {
  return <MentionChip view={viewOf(props.kind, props.value)} />
}

/**
 * t3code's MarkdownFileLink (components/chat/MarkdownFileLink.tsx) for a file a reply links to: a context chip with the
 * chat-markdown-file-link class, its document hue (documentChipKindForFileName) or the mention hue, the file's Pierre
 * icon and its name, set left to right.
 */
export function MarkdownFileLink(props: { id: string; name: string }) {
  const gone = () => fileMeta(props.id)?.state === "missing"
  return (
    <TooltipLabel
      label={props.name}
      variant="code"
      class="pointer-events-auto"
      render={(trigger) => (
        <a
          {...trigger}
          href={fileUrl(props.id)}
          dir="ltr"
          class={contextChipClass(documentChipKind(props.name) ?? "mention", contextChipStateClass + " chat-markdown-file-link")}
          data-slot="context-chip"
          data-state={gone() ? "unresolved" : undefined}
          data-file={props.id}
          onClick={(event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey) return
            event.preventDefault()
            event.stopPropagation()
            openFile({ id: props.id, name: props.name }, event.currentTarget)
          }}
        >
          <span class={chipLead.slot} data-lead="pierre" aria-hidden="true">
            <PierreEntryIcon pathValue={props.name} class="size-[1em]" />
          </span>
          <span class={contextChipLabelClass} data-slot="context-chip-label">
            {props.name}
          </span>
        </a>
      )}
    />
  )
}

/**
 * The ProseMirror spec of a chip in the editor: the same markup as MentionChip, built once when the node renders. The
 * label is stored on the node so a draft restores without waiting for any list.
 */
export function mentionSpec(kind: MentionKind | "link", value: string, label: string): [string, Record<string, string>, ...unknown[]] {
  const view = viewOf(kind, value)
  const svg = "http://www.w3.org/2000/svg svg"
  const lead = view.lead
  const pierreSlot = (path: string, entryKind: "file" | "directory") => {
    void loadPierreIcons()
    const mod = pierreIcons()
    const resolved = mod?.resolvePierreIconForEntry(path, entryKind)
    if (resolved) {
      const colors = mod!.ICON_COLORS[resolved.token ?? "default"] ?? mod!.ICON_COLORS.default!
      return ["span", { class: chipLead.slot, "data-lead": "pierre", "aria-hidden": "true" }, [svg, { viewBox: "0 0 16 16", class: "size-3.5 shrink-0", style: `color: ${colors}` }, ["use", { href: `#${resolved.name}` }]]]
    }
    return ["span", { class: chipLead.slot, "data-lead": "pierre", "aria-hidden": "true" }, [svg, { viewBox: "0 0 256 256", class: "size-3.5 shrink-0 fill-current opacity-85" }, ["use", { href: entryKind === "directory" ? "#i-folder-simple" : "#i-file" }]]]
  }
  const slot =
    lead.type === "avatar" ? ["span", { class: chipLead.slot + " " + chipLead.avatar, "aria-hidden": "true" }, lead.text]
    : lead.type === "thumb" ? ["img", { class: chipLead.slot + " " + chipLead.thumb, src: lead.src, alt: "", draggable: "false" }]
    : lead.type === "slash" ? ["span", { class: chipLead.slot + " " + chipLead.slash, "aria-hidden": "true" }, "/"]
    : lead.type === "favicon" ? ["span", { class: chipLead.slot + " " + chipLead.favicon, "aria-hidden": "true" }, [svg, { "data-fav-glyph": "", class: "fill-current" }, ["use", { href: "#i-globe" }]], ["img", { src: iconUrl(lead.host), alt: "", draggable: "false", decoding: "async" }]]
    : lead.type === "pierre" ? pierreSlot(lead.path, kind === "folder" ? "directory" : "file")
    : lead.type === "icon" || lead.type === "mark" ? ["span", { class: chipLead.slot, "data-lead": lead.type, "aria-hidden": "true" }, [svg, { viewBox: "0 0 256 256", class: "size-3.5 shrink-0 fill-current" }, ["use", { href: `#i-${lead.icon}` }]]]
    : null
  const tip = tipOf(view)
  const size = fileSizeLabel(view)
  const attrs = { class: contextChipClass(chipKind({ kind, label: label || view.label }), contextChipStateClass + " " + chipLead.selected), "data-slot": "context-chip", ...(view.gone ? { "data-state": "unresolved" } : {}), "data-mention": "", "data-k": view.look, "data-kind": kind, "data-value": value, ...(kind === "file" ? { "data-label": label || view.label } : {}), contenteditable: "false", ...(tip ? { title: tip } : {}), ...(view.gone ? { "data-gone": "" } : {}) }
  // t3code's composer file chips (composerContextPresentation.tsx over ImageChipButton and FileChip): the name middle-
  // truncated, its size, and a suffix slot the composer fills with the upload's percentage.
  const text =
    kind === "file"
      ? ["span", { class: contextChipLabelClass + " " + FILE_CHIP_LABEL_CLASS, "data-slot": "context-chip-label" }, ["span", { class: FILE_CHIP_NAME_CLASS }, middleTruncateAttachmentName(label || view.label)], ...(size ? [["span", { class: FILE_CHIP_SIZE_CLASS }, size]] : []), ["span", { class: "text-3xs text-current empty:hidden", "data-slot": "context-chip-suffix" }]]
      : ["span", { class: contextChipLabelClass, "data-slot": "context-chip-label" }, label || view.label]
  return ["span", attrs, ...(slot ? [slot] : []), text]
}

/** Lists for the composer's menu, grouped as the prototype: @ helpers, people, files, apps; # channels, tasks; / skills. */
export const GROUP_NAMES: Record<string, string> = { helper: "Helpers", person: "People", file: "Files", folder: "Folders", app: "Apps", channel: "Channels", task: "Tasks", skill: "Skills" }

export function LeadOnly(props: { view: View }) {
  return (
    <span class={contextChipClass(chipKind(props.view), "text-secondary")} data-k={props.view.look}>
      <LeadSlot lead={props.view.lead} />
    </span>
  )
}
