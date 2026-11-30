import { limits } from "~/lib/limits"
import { createSignal, Show, untrack } from "solid-js"
import type { JSX } from "@solidjs/web"
import { createMenuController, Menu, MenuContent, MenuItem, MenuItemIcon, MenuSeparator } from "~/components/ui/menu"
import { Icon } from "~/components/ui/icon"
import { animate, dur } from "~/lib/motion"
import { MentionChip, viewOf } from "./mention"
import { DoneItem } from "./done-item"

export const webHost = (href: string | undefined): string | null => {
  if (!href) return null
  try {
    const url = new URL(href, location.href)
    return url.protocol === "http:" || url.protocol === "https:" ? url.hostname : null
  } catch {
    return null
  }
}

/** What the worker's resolver (GET /api/link) says about a page; one fetch per URL per session, shared by every link and card. */
export interface LinkPreview {
  readonly url: string
  readonly title: string | null
  readonly site: string
  readonly favicon: string | null
  readonly image: string | null
}

const previews = new Map<string, () => LinkPreview | null | undefined>()

/** The page's preview: undefined while it loads, null when the resolver refused the URL. */
export function linkPreview(href: string): LinkPreview | null | undefined {
  let read = previews.get(href)
  if (!read) {
    const [get, set] = createSignal<LinkPreview | null | undefined>(undefined)
    void fetch(`/api/link?url=${encodeURIComponent(href)}`)
      .then((response) => (response.ok ? (response.json() as Promise<LinkPreview>) : null))
      .catch(() => null)
      .then((value) => set(() => value))
    previews.set(href, get)
    read = get
  }
  return read()
}

/** Favicon bytes come through the worker, so the client never hotlinks a third-party host. */
export const iconUrl = (host: string) => `/api/link/icon?host=${encodeURIComponent(host)}`

const failed = new Set<string>()

/** The icon box is reserved before the bytes arrive; the favicon fades in over the globe, so nothing on the line moves. */
export function fadeFavicon(img: HTMLImageElement) {
  const opts = { duration: dur.tooltip, fill: "forwards" as const }
  animate(img, [{ opacity: 0 }, { opacity: 1 }], opts)
  animate(img.parentElement?.querySelector("[data-fav-glyph]"), [{ opacity: 1 }, { opacity: 0 }], opts)
}

/** The globe stays; the box keeps the URL that failed (data-icon-failed) so a journey can report why. */
export function brokenFavicon(img: HTMLImageElement, host: string) {
  failed.add(host)
  img.parentElement?.setAttribute("data-icon-failed", img.getAttribute("src") ?? "")
  img.remove()
}

/** The globe and, once its bytes arrive, the favicon over it: both fill whatever 14px box holds them. */
function FaviconMarks(props: { host: string }) {
  return (
    <>
      <svg class="pointer-events-none absolute inset-0 block size-full overflow-visible fill-current" data-fav-glyph="">
        <use href="#i-globe" />
      </svg>
      <Show when={!failed.has(props.host)}>
        <img class="absolute inset-0 size-full rounded-sm" src={iconUrl(props.host)} alt="" decoding="async" draggable={false} onLoad={(event) => fadeFavicon(event.currentTarget)} onError={(event) => brokenFavicon(event.currentTarget, untrack(() => props.host))} />
      </Show>
    </>
  )
}

function Favicon(props: { host: string }) {
  return (
    <span class="relative ms-[0.25em] me-[0.2em] inline-block size-[14px] [vertical-align:-0.125em]" aria-hidden="true">
      <FaviconMarks host={props.host} />
    </span>
  )
}

const LEAD = /^https?:\/\//i
const lead = (text: string) => LEAD.exec(text)?.[0].length ?? (Array.from(text.slice(0, 2))[0]?.length ?? 0)

/** Long words break anywhere, short ones (a PR number) stay whole, as T3Code's breakableExternalLinkText. */
const breakable = (text: string) =>
  Array.from(text.matchAll(/\s+|\S+/g), ({ 0: word }) => (word.length <= limits["link-word"] ? word : <span class="[overflow-wrap:anywhere]">{word}</span>))

/** A bare URL reads as host and path, cut at the TDS length with one ellipsis. */
export function shortUrl(href: string) {
  const bare = href.replace(LEAD, "").replace(/^www\./, "").replace(/\/$/, "")
  return bare.length > limits["link-chars"] ? `${bare.slice(0, limits["link-chars"]).replace(/[./-]+$/, "")}…` : bare
}

const bare = (text: string) => text.trim().toLowerCase().replace(LEAD, "").replace(/^www\./, "").replace(/\/$/, "")

/**
 * A link is a chip when its text is the address itself: a bare URL, or a label that is the URL or a prefix of it with no
 * spaces (`[x.com/a](https://x.com/a)`). Any other words stay words, with the favicon in front.
 */
export function isAddressLabel(label: string | null, href: string) {
  if (label === null || /\s/.test(label.trim()) || !label.includes(".")) return false
  const text = bare(label).replace(/…$/, "")
  return text.length > 0 && bare(href).startsWith(text)
}

/**
 * An external link in prose, after T3Code's MarkdownExternalLink. An address is a link token (words, not a pill, with its
 * favicon); words keep their flow with the favicon glued to the first characters.
 * Both open the shared mention card.
 */
export function ExternalLink(props: { href: string; host: string; text: string | null; chip: boolean; children?: JSX.Element }) {
  return (
    <Show
      when={props.chip && props.text}
      fallback={
        <a class="text-info-foreground no-underline hover:bg-[radial-gradient(circle,currentcolor_0.75px,transparent_1px)] hover:bg-[size:4px_2px] hover:bg-[position:left_bottom] hover:bg-repeat-x focus-visible:bg-[radial-gradient(circle,currentcolor_0.75px,transparent_1px)] focus-visible:bg-[size:4px_2px] focus-visible:bg-[position:left_bottom] focus-visible:bg-repeat-x" data-link="web" data-shape="words" data-mention="" data-kind="link" data-value={props.href} href={props.href} target="_blank" rel="noopener noreferrer">
          <Show
            when={props.text}
            fallback={
              <span class="[overflow-wrap:anywhere]">
                <Favicon host={props.host} />
                {props.children}
              </span>
            }
          >
            {(text) => (
              <>
                <span class="whitespace-nowrap">
                  <Favicon host={props.host} />
                  {text().slice(0, lead(text()))}
                </span>
                {breakable(text().slice(lead(text())))}
              </>
            )}
          </Show>
        </a>
      }
    >
      <MentionChip view={viewOf("link", props.href)} />
    </Show>
  )
}

const linkMenu = createMenuController<string>()

/** Right-click on a link in chat opens Open and Copy, as T3Code's external link context menu; plain clicks still navigate. */
export function LinkMenu() {
  const run = (action: string) => {
    const href = linkMenu.getPayload()
    if (!href) return
    if (action === "open") open(href, "_blank", "noopener,noreferrer")
  }
  return (
    <Menu controller={linkMenu} onAction={(value) => run(String(value))}>
      <MenuContent<string> data-edge-fade="y" align="start">
        {(state) => (
          <>
            <span class="px-2 py-1.5 text-xs font-medium text-muted-foreground">{webHost(state.payload) ?? ""}</span>
            <MenuSeparator />
            <MenuItem value="open">
              <MenuItemIcon>
                <Icon class="size-4" name="arrow-square-out" />
              </MenuItemIcon>
              Open Link
            </MenuItem>
            <DoneItem value="copy" icon="link-simple" label="Copy Link" done="Link copied" failed="Couldn’t copy" run={() => navigator.clipboard.writeText(state.payload ?? "")} close={() => void linkMenu.close()} />
          </>
        )}
      </MenuContent>
    </Menu>
  )
}

export function openLinkMenu(event: MouseEvent) {
  const anchor = (event.target as Element | null)?.closest?.("a[data-link=web]") as HTMLAnchorElement | null
  if (!anchor || event.shiftKey) return
  event.preventDefault()
  const at = DOMRect.fromRect({ x: event.clientX, y: event.clientY, width: 0, height: 0 })
  void linkMenu.open({ payload: anchor.href, anchor: { getBoundingClientRect: () => at } as Element })
}
