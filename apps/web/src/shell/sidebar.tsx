/**
 * Duet's sidebar: search and the sidebar toggle on top, Everything, then the channels, each with its own icon in its own
 * colour and a "…" on hover, and the account at the foot. No pins, shelves, notifications or bulk actions.
 */
import { MAIN_THREAD_ID } from "@tock/protocol"
import type { JSX } from "@solidjs/web"
import { createMemo, createSignal, For, Show, untrack } from "solid-js"
import { useNavigate, useParams } from "@solidjs/router"
import { createHotkey } from "@tanstack/solid-hotkeys"
import { Menu, MenuContent, MenuItem, MenuItemLabel, MenuSeparator, MenuShortcut, MenuTrigger } from "~/components/ui/menu"
import { Icon } from "~/components/ui/icon"
import { buttonClass, IconButton } from "~/components/ui/button"
import { cn } from "~/lib/utils"
import { glyphOf } from "../lib/glyph"
import { app, preload, titleOf, warmSync, type Session } from "../state/app"
import { RenameField, renaming, setRenaming, threadMenu, ThreadMenu } from "./thread-menu"
import { ConfirmDialogHost } from "./confirm-dialog"
import { MoveDialog } from "./move-dialog"
import { IconPicker } from "./icon-picker"
import { NewChannel, setNaming } from "./new-channel"
import { Instructions } from "./instructions"
import { appHotkeys } from "./hotkeys"
import { setPaletteOpen } from "./palette"
import { narrow } from "./narrow"
import { stillKey } from "./resize"
import { setShortcutsOpen } from "./shortcuts"

const OPEN_KEY = "tock.sidebar.open"
const [sidebarOpen, setOpen] = createSignal(localStorage.getItem(OPEN_KEY) !== "0")
export { sidebarOpen }

export const toggleSidebar = (next = !untrack(sidebarOpen)) => {
  setOpen(next)
  try {
    localStorage.setItem(OPEN_KEY, next ? "1" : "0")
  } catch {}
  requestAnimationFrame(() => document.querySelector<HTMLElement>(next ? "[data-sidebar-close]" : "[data-chat-header-start] > button")?.focus({ preventScroll: true }))
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" })
const initialOf = (name: string) => graphemes.segment(name.trim())[Symbol.iterator]().next().value?.segment.toLocaleUpperCase()

/** Duet's sidebar row: 36 tall, 8 radius, 13.5/20 text, a 7% wash on hover and 15% when it is the open one. */
/**
 * Duet's rail, measured from its DOM: rows are 36 tall. Everything is a 12px-radius row with a 28px icon box; a channel
 * is indented 24px with an 8px radius, a 24x16 icon box and a hairline hook (8x12, its corner rounded) curling in from
 * the left. The open row takes the selected fill and layers the hover over it; any other row washes on hover, and its
 * label is secondary. Row actions (24px ghost buttons) show on hover, focus or while their menu is open.
 */
const rowEnd = "absolute end-1 top-1.5 flex gap-0 opacity-0 transition-opacity duration-fast group-hover/row:opacity-100 group-focus-within/row:opacity-100 group-has-[[aria-expanded=true]]/row:opacity-100 pointer-coarse:opacity-100"

function ChannelRow(props: { session: Session; current?: string }) {
  const navigate = useNavigate()
  const glyph = () => glyphOf(props.session)
  const open = () => props.current === props.session.id
  const go = () => {
    const id = untrack(() => props.session.id)
    warmSync(id)
    navigate(`/t/${id}`)
  }
  return (
    <li
      data-row-wrap=""
      data-id={props.session.id}
      class={cn(
        "group/row relative ms-6 rounded-lg before:pointer-events-none before:absolute before:-start-2 before:top-1.5 before:h-3 before:w-2 before:rounded-es-sm before:border-s before:border-b before:border-strong",
        open() && "bg-fill-ghost-selected hover:layers-1-fill-ghost-hover",
      )}
      onContextMenu={(e) => (e.preventDefault(), e.currentTarget.querySelector<HTMLElement>("[data-row-more]")?.click())}
    >
      <a
        href={`/t/${props.session.id}`}
        data-row=""
        class={cn(
          "flex h-9 w-full min-w-0 cursor-pointer select-none items-center gap-xs rounded-lg px-sm text-start outline-hidden focus-visible:shadow-focus group-hover/row:pe-8 group-focus-within/row:pe-8 group-has-[[aria-expanded=true]]/row:pe-8 pointer-coarse:pe-8",
          !open() && "group-hover/row:bg-fill-ghost-hover group-has-[[aria-expanded=true]]/row:bg-fill-ghost-hover",
        )}
        aria-current={open() ? "page" : undefined}
        aria-label={`${titleOf(props.session)} channel`}
        onPointerEnter={() => preload(untrack(() => props.session.id))}
        onClick={(e) => (e.preventDefault(), go())}
        onDblClick={() => setRenaming(untrack(() => props.session.id))}
      >
        <span class="grid h-4 w-6 flex-none place-items-center">
          <Icon name={glyph().icon} variant="duet" class={cn("size-4", glyph().hue)} />
        </span>
        <span class={cn("min-w-0 flex-1 truncate text-body", open() ? "text-primary" : "text-secondary")} title={titleOf(props.session)}>
          <Show when={renaming() === props.session.id} fallback={titleOf(props.session)}>
            <RenameField session={props.session} label="Channel name" class="-mx-1 w-full rounded-sm bg-surface-panel px-1 text-primary caret-(--cds-text-accent) outline-none" onClose={() => setRenaming(undefined)} />
          </Show>
        </span>
        <Show when={props.session.meta.unread && !open()}>
          <span aria-label="Unread" class="size-1.75 flex-none rounded-full bg-fill-accent group-hover/row:hidden" />
        </Show>
      </a>
      <span data-part="row-end" class={rowEnd}>
        <MenuTrigger
          controller={threadMenu}
          payload={props.session}
          data-row-more=""
          aria-label={`More for the ${titleOf(props.session)} channel`}
          class={buttonClass("ghost", "icon-xs")}
        >
          <Icon name="dots-three" />
        </MenuTrigger>
      </span>
    </li>
  )
}

/** The account row and its menu: settings, language, shortcuts, help, and out. */
function Account() {
  return (
    <Menu onAction={(value) => value === "shortcuts" && setShortcutsOpen(true)}>
      <MenuTrigger class="flex min-w-0 flex-1 items-center gap-1.5 rounded-xl py-sm ps-1.5 pe-sm text-start outline-hidden transition-[background-color] duration-fast hover:bg-fill-ghost-hover focus-visible:shadow-focus aria-expanded:bg-fill-ghost-hover" aria-label="Account">
        <span class="grid size-avatar-sm flex-none place-items-center rounded-full bg-fill-warning text-[0.5625rem] leading-none font-control text-on-warning" aria-hidden="true">
          {initialOf(app.owner?.name ?? "") ?? "·"}
        </span>
        <span class="flex min-w-0 flex-1 items-center gap-1 text-body">
          <span class="min-w-0 truncate font-control text-primary">{app.owner?.name ?? ""}</span>
          <span class="text-secondary">·</span>
          <span class="text-secondary">Pro</span>
        </span>
      </MenuTrigger>
      <MenuContent side="top" align="start" class="w-65.5">
        <div class="px-2.5 pt-1.5 pb-2 text-footnote text-secondary">{app.owner?.email ?? ""}</div>
        <MenuItem value="settings">
          <Icon name="gear-six" />
          <MenuItemLabel>Settings</MenuItemLabel>
        </MenuItem>
        <MenuItem value="language">
          <Icon name="globe" />
          <MenuItemLabel>Language</MenuItemLabel>
          <MenuShortcut>
            <Icon class="size-3.5" name="caret-right" />
          </MenuShortcut>
        </MenuItem>
        <MenuItem value="shortcuts">
          <Icon name="keyboard" />
          <MenuItemLabel>Keyboard shortcuts</MenuItemLabel>
          <MenuShortcut>⌘ /</MenuShortcut>
        </MenuItem>
        <MenuSeparator />
        <MenuItem value="help">
          <Icon name="question" />
          <MenuItemLabel>Get help</MenuItemLabel>
        </MenuItem>
        <MenuItem value="learn">
          <Icon name="info" />
          <MenuItemLabel>Learn more</MenuItemLabel>
          <MenuShortcut>
            <Icon class="size-3.5" name="caret-right" />
          </MenuShortcut>
        </MenuItem>
        <MenuSeparator />
        <MenuItem value="logout">
          <Icon name="sign-out" />
          <MenuItemLabel>Log out</MenuItemLabel>
        </MenuItem>
      </MenuContent>
    </Menu>
  )
}

export function Sidebar() {
  const params = useParams<{ id?: string }>()
  const navigate = useNavigate()
  const channels = createMemo(() => app.sessions.filter((session) => session.id !== MAIN_THREAD_ID))
  const everything = () => !params.id || params.id === MAIN_THREAD_ID
  createHotkey(appHotkeys["sidebar.toggle"], stillKey(() => toggleSidebar()))

  return (
    <aside
      data-app-sidebar=""
      class="relative min-h-0 w-(--spacing-nav) flex-none overflow-hidden transition-[width,opacity] duration-sheet ease-snap data-collapsed:w-0 data-collapsed:opacity-0 in-data-narrow:has-[~[data-pane=thread]]:hidden in-data-narrow:has-[~[data-pane=home]]:w-auto! in-data-narrow:has-[~[data-pane=home]]:min-w-0 in-data-narrow:has-[~[data-pane=home]]:flex-1"
      data-collapsed={sidebarOpen() || narrow() ? undefined : ""}
      inert={!sidebarOpen() && !narrow()}
    >
      <nav aria-label="Channels" class="flex h-full w-(--spacing-nav) min-h-0 flex-col overflow-x-hidden overflow-y-auto border-e in-data-narrow:w-full">
        <div class="mx-pad-sm flex shrink-0 items-center gap-1 border-b pt-[calc(var(--cds-pad-md)+(var(--cds-h-control)-var(--cds-avatar-md))/2)] pb-sm">
          <span class="grid size-avatar-md flex-none place-items-center">
            <IconButton data-sidebar-close="" variant="ghost-muted" class="in-data-narrow:invisible" label="Hide sidebar" side="right" onClick={() => toggleSidebar(false)}>
              <Icon class="size-5" name="sidebar-simple" />
            </IconButton>
          </span>
          <h2 class="m-0 flex min-w-0 flex-1 items-center">
            <a href={`/t/${MAIN_THREAD_ID}`} class="rounded-sm font-voice text-wordmark text-primary no-underline outline-hidden focus-visible:shadow-focus" onClick={(e) => (e.preventDefault(), navigate(`/t/${MAIN_THREAD_ID}`))}>
              Tock
            </a>
          </h2>
          {/* Duet's More options popover (screen 03): one row under the button. Duet's leaves for claude.ai; Tock's opens the shortcuts. */}
          <Menu onAction={(value) => value === "shortcuts" && setShortcutsOpen(true)}>
            <MenuTrigger class={buttonClass("ghost-muted", "icon")} aria-label="More options">
              <Icon class="size-5" name="dots-three" />
            </MenuTrigger>
            <MenuContent side="bottom" align="center">
              <MenuItem value="shortcuts">
                <Icon name="keyboard" />
                <MenuItemLabel>Keyboard shortcuts</MenuItemLabel>
              </MenuItem>
            </MenuContent>
          </Menu>
          <IconButton variant="ghost-muted" label="Search" side="bottom" onClick={() => setPaletteOpen(true)}>
            <Icon class="size-5" name="magnifying-glass" />
          </IconButton>
        </div>

        <div class="flex min-h-28 grow flex-col overflow-x-hidden overflow-y-auto" data-roster="">
          <ul class="m-0 flex shrink-0 list-none flex-col gap-xs px-sm pt-1">
            <li class={cn("group/row relative rounded-xl", everything() && "bg-fill-ghost-selected hover:layers-1-fill-ghost-hover")}>
              <a
                href={`/t/${MAIN_THREAD_ID}`}
                aria-current={everything() ? "page" : undefined}
                class={cn(
                  "flex w-full min-w-0 flex-1 cursor-pointer select-none items-center gap-1.5 rounded-xl px-sm py-1 ps-0.5 text-start outline-hidden focus-visible:shadow-focus group-hover/row:pe-14 group-focus-within/row:pe-14 pointer-coarse:pe-14",
                  !everything() && "group-hover/row:bg-fill-ghost-hover",
                )}
                onClick={(e) => (e.preventDefault(), navigate(`/t/${MAIN_THREAD_ID}`))}
              >
                <span class="grid size-7 flex-none place-items-center">
                  <Icon class="size-4 text-channel-clay-ink [--icon-fill-opacity:0.3] [--icon-fill:currentColor]" name="layers" />
                </span>
                <span class="min-w-0 flex-1 truncate text-body font-control text-primary">Everything</span>
              </a>
              <span data-part="row-end" class={rowEnd}>
                <NewMenu trigger={buttonClass("ghost", "icon-xs")}>
                  <Icon name="plus" />
                </NewMenu>
              </span>
            </li>
          </ul>

          <div class="relative flex shrink-0 flex-col gap-0.5 px-sm pb-sm">
            <ul aria-label="Channels" class="-mx-2 -my-0.5 flex shrink-0 list-none flex-col gap-0.5 px-2 py-0.5">
              <For each={channels()} keyed={(session) => session.id}>
                {(session) => <ChannelRow session={session()} current={params.id} />}
              </For>
            </ul>
            <div class="flex shrink-0 items-center gap-xs pe-1">
              <NewMenu trigger="ms-6 flex h-9 w-full min-w-0 items-center gap-xs rounded-lg px-sm text-start text-body text-secondary outline-hidden transition-[background-color] duration-fast hover:bg-fill-ghost-hover focus-visible:shadow-focus data-popup-open:bg-fill-ghost-hover">
                <span class="grid h-4 w-6 flex-none place-items-center">
                  <Icon class="size-4" name="plus" />
                </span>
                New channel
              </NewMenu>
            </div>
          </div>
        </div>

        <div class="flex shrink-0 items-center gap-xs border-t p-sm">
          <Account />
          <span class="flex items-center gap-xs">
            <IconButton label="Get the app" size="icon-xs" variant="ghost-muted">
              <Icon name="device-mobile" />
            </IconButton>
            <IconButton label="Send feedback" size="icon-xs" variant="ghost-muted">
              <Icon name="megaphone" />
            </IconButton>
          </span>
        </div>
      </nav>
      <ThreadMenu />
      <ConfirmDialogHost />
      <MoveDialog />
      <IconPicker />
      <NewChannel />
      <Instructions />
    </aside>
  )
}

/** Duet's "New channel or group" popover (screen 04): channels are the only kind Tock has, so New group is drawn and off. */
function NewMenu(props: { trigger: string; children: JSX.Element }) {
  return (
    <Menu onAction={(value) => value === "channel" && setNaming(true)}>
      <MenuTrigger class={props.trigger} aria-label="New channel or group">
        {props.children}
      </MenuTrigger>
      <MenuContent side="bottom" align="start">
        <MenuItem value="channel">
          <MenuItemLabel>New channel</MenuItemLabel>
        </MenuItem>
        <MenuItem value="group" disabled>
          <MenuItemLabel>New group</MenuItemLabel>
        </MenuItem>
      </MenuContent>
    </Menu>
  )
}
