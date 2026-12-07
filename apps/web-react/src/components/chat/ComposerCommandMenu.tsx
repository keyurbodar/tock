import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { Bookmark, ClipboardList, Command, Hash, Keyboard, Paperclip, SquarePen } from "lucide-react"
import { LeadOnly, type View } from "~/chat/composer/mention"
import {
  findTriggerMatch,
  type ActiveTriggerMatch,
  type MentionToken,
  type SuggestEditor,
  type TriggerChar,
} from "~/chat/composer/mention-input"
import { PierreEntryIcon } from "~/components/chat/PierreEntryIcon"
import { menuItemClass, menuPopupClass, menuViewportClass } from "~/components/ui/menu"
import { cn } from "~/lib/utils"

/**
 * Ported from apps/web/src/components/chat/ComposerCommandMenu.tsx:
 * The composer's @, # and / suggestions driven by TipTap's SuggestEditor adapter.
 * Keeps focus in the editor, handles ArrowUp/ArrowDown/Enter/Tab/Escape, and inserts
 * either a Mention chip node or runs a slash command.
 */
export type ComposerCommandKind = "path" | "thread" | "slash-command" | "mention"

export type ComposerCommandIcon =
  | "note-pencil"
  | "bookmark-simple"
  | "paperclip"
  | "clipboard-text"
  | "keyboard"
  | "hash"
  | "command"

export interface ComposerCommandItem {
  readonly id: string
  readonly kind: ComposerCommandKind
  readonly label: string
  readonly description: string
  /** The heading this row sits under (helpers, files, apps, commands). */
  readonly group?: string
  /** A path row's file name, drawn with Pierre's icon. */
  readonly path?: string
  /** A mention's chip lead (a helper, an app, a channel, a skill). */
  readonly view?: View
  readonly icon?: ComposerCommandIcon
  /** The chip choosing this row inserts in place of the trigger and query. */
  readonly mention?: MentionToken
  /** What choosing this row does once the trigger and query are removed, when it inserts nothing. */
  readonly run?: () => void
}

export interface ComposerTriggerMatch {
  readonly char: TriggerChar
  readonly query: string
  readonly start: number
  readonly end: number
}

export interface ComposerMenuController {
  readonly isOpen: () => boolean
  readonly close: () => void
  readonly getMatch: () => ActiveTriggerMatch | null
}

function CommandRowIcon({ icon, kind }: { readonly icon?: ComposerCommandIcon; readonly kind: ComposerCommandKind }) {
  switch (icon) {
    case "note-pencil":
      return <SquarePen className="size-4" aria-hidden="true" />
    case "bookmark-simple":
      return <Bookmark className="size-4" aria-hidden="true" />
    case "paperclip":
      return <Paperclip className="size-4" aria-hidden="true" />
    case "clipboard-text":
      return <ClipboardList className="size-4" aria-hidden="true" />
    case "keyboard":
      return <Keyboard className="size-4" aria-hidden="true" />
    case "hash":
      return <Hash className="size-4" aria-hidden="true" />
    default:
      return kind === "thread" ? (
        <Hash className="size-4" aria-hidden="true" />
      ) : (
        <Command className="size-4" aria-hidden="true" />
      )
  }
}

export function ComposerCommandMenu({
  editor,
  items,
  label,
  controllerRef,
  onMatchChange,
}: {
  readonly editor: SuggestEditor | undefined
  readonly items: ReadonlyArray<ComposerCommandItem>
  readonly label: string
  readonly controllerRef: { current: ComposerMenuController }
  readonly onMatchChange: (match: ComposerTriggerMatch | null) => void
}) {
  const [match, setMatch] = useState<ActiveTriggerMatch | null>(null)
  const [dismissedStart, setDismissedStart] = useState<number | null>(null)
  const [highlightedIndex, setHighlightedIndex] = useState(0)
  const [anchorRect, setAnchorRect] = useState<{ left: number; top: number } | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)

  const open = match !== null && dismissedStart !== match.start && items.length > 0

  const matchRef = useRef(match)
  matchRef.current = match
  const openRef = useRef(open)
  openRef.current = open
  const itemsRef = useRef(items)
  itemsRef.current = items
  const highlightedRef = useRef(highlightedIndex)
  highlightedRef.current = highlightedIndex

  const closeMenu = useCallback(() => {
    setDismissedStart(matchRef.current?.start ?? -1)
    setMatch(null)
    onMatchChange(null)
  }, [onMatchChange])

  controllerRef.current = {
    isOpen: () => openRef.current,
    close: closeMenu,
    getMatch: () => matchRef.current,
  }

  const selectItem = useCallback(
    (item: ComposerCommandItem) => {
      const current = matchRef.current
      if (!editor || !current) return
      const range = { start: current.start, end: current.end }
      setMatch(null)
      setDismissedStart(null)
      onMatchChange(null)
      if (item.mention) {
        editor.replace(range, {
          type: "mention",
          value: item.mention.value,
          label: item.mention.label,
          data: { ...item.mention },
        })
      } else {
        editor.replace(range, "")
        item.run?.()
      }
    },
    [editor, onMatchChange],
  )

  useEffect(() => {
    if (!editor) {
      setMatch(null)
      onMatchChange(null)
      return
    }
    const updateMatch = (fromUserInput: boolean) => {
      const next = findTriggerMatch(editor)
      if (!next) {
        setMatch(null)
        setDismissedStart(null)
        onMatchChange(null)
        return
      }
      if (fromUserInput) {
        setDismissedStart((prev) => (prev === next.start ? null : prev))
      }
      setMatch(next)
      setHighlightedIndex(0)
      onMatchChange(next)
      const rect = editor.rectAt(next.start)
      if (rect) {
        setAnchorRect({ left: rect.x, top: rect.y })
      }
    }

    const unsubscribe = editor.subscribe((change) => {
      if (change.type === "input") {
        if (!change.user) {
          setMatch(null)
          onMatchChange(null)
          return
        }
        updateMatch(true)
      } else if (change.type === "selection") {
        if (matchRef.current) {
          updateMatch(false)
        }
      }
    })

    return unsubscribe
  }, [editor, onMatchChange])

  useEffect(() => {
    const el = editor?.element
    if (!el) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (!openRef.current || itemsRef.current.length === 0) return
      if (event.isComposing || event.keyCode === 229) return
      if (event.key === "ArrowDown") {
        event.preventDefault()
        setHighlightedIndex((i) => (i + 1) % itemsRef.current.length)
        return
      }
      if (event.key === "ArrowUp") {
        event.preventDefault()
        setHighlightedIndex((i) => (i - 1 + itemsRef.current.length) % itemsRef.current.length)
        return
      }
      if (event.key === "Enter" || event.key === "Tab") {
        const chosen = itemsRef.current[highlightedRef.current]
        if (!chosen) return
        event.preventDefault()
        selectItem(chosen)
        return
      }
      if (event.key === "Escape") {
        event.preventDefault()
        closeMenu()
      }
    }
    el.addEventListener("keydown", onKeyDown, true)
    return () => el.removeEventListener("keydown", onKeyDown, true)
  }, [editor, selectItem, closeMenu])

  useEffect(() => {
    if (!open) return
    const onPointerDownOutside = (event: MouseEvent) => {
      const target = event.target as Node | null
      if (!target) return
      if (listRef.current?.contains(target)) return
      if (editor?.element?.contains(target)) return
      closeMenu()
    }
    document.addEventListener("mousedown", onPointerDownOutside)
    return () => document.removeEventListener("mousedown", onPointerDownOutside)
  }, [open, editor, closeMenu])

  useEffect(() => {
    if (!open) return
    const active = listRef.current?.querySelector<HTMLElement>('[data-highlighted=""]')
    active?.scrollIntoView({ block: "nearest" })
  }, [open, highlightedIndex])

  const sections = useMemo(() => {
    const out: { group: string | undefined; items: { item: ComposerCommandItem; index: number }[] }[] = []
    items.forEach((item, index) => {
      const last = out.at(-1)
      if (last && last.group === item.group) last.items.push({ item, index })
      else out.push({ group: item.group, items: [{ item, index }] })
    })
    return out
  }, [items])

  if (!open || typeof document === "undefined") return null

  const viewportWidth = typeof window !== "undefined" ? window.innerWidth : 1024
  const menuWidth = 320
  const composerFormRect = editor?.element?.closest("[data-chat-composer-form]")?.getBoundingClientRect()
  const left = Math.max(8, Math.min(anchorRect?.left ?? composerFormRect?.left ?? 16, viewportWidth - menuWidth - 8))
  const anchorTop = composerFormRect ? Math.min(composerFormRect.top, anchorRect?.top ?? composerFormRect.top) : anchorRect?.top
  const bottom =
    typeof window !== "undefined" && anchorTop !== undefined
      ? Math.max(8, window.innerHeight - anchorTop + 8)
      : 72

  const renderRows = (rows: { item: ComposerCommandItem; index: number }[]) =>
    rows.map(({ item, index }) => (
      <div
        key={item.id}
        role="option"
        aria-selected={index === highlightedIndex}
        data-highlighted={index === highlightedIndex ? "" : undefined}
        onMouseEnter={() => setHighlightedIndex(index)}
        onMouseDown={(event) => {
          event.preventDefault()
          selectItem(item)
        }}
        className={cn(menuItemClass, "cursor-default")}
      >
        <span className="mx-0.5 flex size-4 shrink-0 items-center justify-center text-secondary" aria-hidden="true">
          {item.view ? (
            <LeadOnly view={item.view} />
          ) : item.path ? (
            <PierreEntryIcon pathValue={item.path} kind="file" />
          ) : (
            <CommandRowIcon icon={item.icon} kind={item.kind} />
          )}
        </span>
        <span className="min-w-0 max-w-[60%] shrink-0 truncate">{item.label}</span>
        <span className="ms-auto min-w-0 truncate ps-3 text-footnote font-normal text-muted" title={item.description}>
          {item.description}
        </span>
      </div>
    ))

  return createPortal(
    <div
      ref={listRef}
      data-composer-suggestions=""
      style={{ position: "fixed", left: `${left}px`, bottom: `${bottom}px` }}
      className={cn(menuPopupClass, "z-[130] w-80 max-w-[min(20rem,calc(100vw-2rem))]")}
    >
      <div
        role="listbox"
        aria-label={label}
        className={cn(menuViewportClass, "max-h-[min(20rem,45dvh)] overscroll-y-contain scroll-py-1.5")}
      >
        {sections.map((section, sIdx) =>
          section.group ? (
            <div key={section.group} role="group" aria-label={section.group}>
              <div className={cn("px-2.5 py-1 text-footnote font-medium text-muted", sIdx > 0 && "mt-1")}>
                {section.group}
              </div>
              {renderRows(section.items)}
            </div>
          ) : (
            <div key={`ungrouped-${sIdx}`}>{renderRows(section.items)}</div>
          ),
        )}
      </div>
    </div>,
    document.body,
  )
}
