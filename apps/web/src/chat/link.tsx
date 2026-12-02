import { createMenuController, Menu, MenuContent, MenuGroup, MenuGroupLabel, MenuItem, MenuItemLabel, MenuSeparator } from "~/components/ui/menu"
import { Icon } from "~/components/ui/icon"
import { DoneItem } from "./done-item"
import { writeTextToClipboard } from "~/components/ui/copy"

export const webHost = (href: string | undefined): string | null => {
  if (!href) return null
  try {
    const url = new URL(href, location.href)
    return url.protocol === "http:" || url.protocol === "https:" ? url.hostname : null
  } catch {
    return null
  }
}

/** Favicon bytes come through the worker, so the client never hotlinks a third-party host. */
export const iconUrl = (host: string) => `/api/link/icon?host=${encodeURIComponent(host)}`

/** The icon box is reserved before the bytes arrive; the favicon replaces the globe in place (no fade, as t3code's MarkdownLinkFavicon), so nothing on the line moves. */
export function fadeFavicon(img: HTMLImageElement) {
  img.parentElement?.querySelector<SVGElement>("[data-fav-glyph]")?.style.setProperty("opacity", "0")
}

/** The globe stays; the box keeps the URL that failed (data-icon-failed) so a journey can report why. */
export function brokenFavicon(img: HTMLImageElement, _host: string) {
  img.parentElement?.setAttribute("data-icon-failed", img.getAttribute("src") ?? "")
  img.remove()
}

const LEAD = /^https?:\/\//i

/** A bare URL reads as host and path, cut at 26 characters with one ellipsis. */
export function shortUrl(href: string) {
  const bare = href.replace(LEAD, "").replace(/^www\./, "").replace(/\/$/, "")
  return bare.length > 26 ? `${bare.slice(0, 26).replace(/[./-]+$/, "")}…` : bare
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
      <MenuContent<string> align="start">
        {(state) => (
          <MenuGroup>
            <MenuGroupLabel>{webHost(state.payload) ?? ""}</MenuGroupLabel>
            <MenuSeparator />
            <MenuItem value="open">
              <Icon name="arrow-square-out" />
              <MenuItemLabel>Open Link</MenuItemLabel>
            </MenuItem>
            <DoneItem value="copy" icon="link-simple" label="Copy Link" done="Link copied" failed="Couldn’t copy" run={() => writeTextToClipboard(state.payload ?? "", { target: "the link", unavailable: "Copying needs a secure page (https) or a newer browser.", failure: "Couldn’t copy" })} close={() => void linkMenu.close()} />
          </MenuGroup>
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
