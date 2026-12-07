import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import {
  $createTextNode,
  $getNodeByKey,
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  COMMAND_PRIORITY_HIGH,
  KEY_ARROW_DOWN_COMMAND,
  KEY_ARROW_UP_COMMAND,
  KEY_ENTER_COMMAND,
  KEY_ESCAPE_COMMAND,
  KEY_TAB_COMMAND,
} from "lexical"
import { FileCode2, FileText, Hash, Sparkles } from "lucide-react"
import { cn } from "~/lib/utils"
import { titleOf, useSessions } from "~/state/app-store"
import { useSkillsQuery, useStoredFilesQuery, useWorkspaceFilesQuery } from "~/state/queries"
import { formatFileSize } from "~/state/workspace-tree"
import { $createMentionNode, type ComposerMentionKind } from "./MentionNode"

export type MentionTriggerChar = "@" | "#" | "/"

export interface MentionTriggerMatch {
  readonly trigger: MentionTriggerChar
  readonly query: string
  readonly startOffset: number
  readonly endOffset: number
}

export interface MentionOption {
  readonly id: string
  readonly kind: ComposerMentionKind
  readonly value: string
  readonly label: string
  readonly subtitle: string
  readonly group: string
  readonly fileId?: string
  readonly isWorkspaceFile?: boolean
}

interface ActiveMatch extends MentionTriggerMatch {
  readonly nodeKey: string
}

const TRIGGER_RE = /(?:^|[\s(])([@#/])([^\s]*)$/
const MAX_MENTION_RESULTS = 12

export function detectMentionTrigger(textBeforeCaret: string): MentionTriggerMatch | null {
  const match = TRIGGER_RE.exec(textBeforeCaret)
  if (!match) return null
  const trigger = match[1]
  const query = match[2] ?? ""
  if (trigger !== "@" && trigger !== "#" && trigger !== "/") return null
  const endOffset = textBeforeCaret.length
  const startOffset = endOffset - query.length - 1
  return { trigger, query, startOffset, endOffset }
}

export function filterMentionItems(
  items: readonly MentionOption[],
  query: string,
  maxResults = MAX_MENTION_RESULTS,
): MentionOption[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return items.slice(0, maxResults)

  const prefixMatches: MentionOption[] = []
  const substringMatches: MentionOption[] = []

  for (const item of items) {
    const labelLower = item.label.toLowerCase()
    const subtitleLower = item.subtitle.toLowerCase()
    const valueLower = item.value.toLowerCase()
    if (labelLower.startsWith(needle) || valueLower.startsWith(needle)) {
      prefixMatches.push(item)
    } else if (
      labelLower.includes(needle) ||
      subtitleLower.includes(needle) ||
      valueLower.includes(needle)
    ) {
      substringMatches.push(item)
    }
  }

  return [...prefixMatches, ...substringMatches].slice(0, maxResults)
}

function basenameOf(path: string): string {
  const normalized = path.replace(/\/+$/, "")
  const slash = normalized.lastIndexOf("/")
  return slash >= 0 ? normalized.slice(slash + 1) : normalized
}

const TRIGGER_HEADING: Record<MentionTriggerChar, string> = {
  "@": "Files & Workspace",
  "#": "Channels",
  "/": "Skills",
}

const EMPTY_LABEL: Record<MentionTriggerChar, string> = {
  "@": "No matching files",
  "#": "No matching channels",
  "/": "No matching skills",
}

export function MentionPlugin({
  onMenuOpenChange,
}: {
  readonly onMenuOpenChange?: (open: boolean) => void
}) {
  const [editor] = useLexicalComposerContext()
  const [activeMatch, setActiveMatch] = useState<ActiveMatch | null>(null)
  const [selectedIndex, setSelectedIndex] = useState(0)
  const dismissedKeyRef = useRef<string | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)

  const storedFilesQuery = useStoredFilesQuery()
  const workspaceFilesQuery = useWorkspaceFilesQuery()
  const skillsQuery = useSkillsQuery()
  const sessions = useSessions()

  const candidates = useMemo<readonly MentionOption[]>(() => {
    if (!activeMatch) return []

    if (activeMatch.trigger === "@") {
      const stored: MentionOption[] = (storedFilesQuery.data ?? []).map((file) => ({
        id: `file:${file.id}`,
        kind: "file",
        fileId: file.id,
        value: `${file.id}/${file.name}`,
        label: file.name,
        subtitle: file.meta || formatFileSize(file.size),
        group: "Uploaded files",
      }))
      const workspace: MentionOption[] = (workspaceFilesQuery.data ?? []).map((entry) => ({
        id: `workspace:${entry.path}`,
        kind: "file",
        value: entry.path,
        label: basenameOf(entry.path) || entry.path,
        subtitle: entry.path,
        group: "Workspace",
        isWorkspaceFile: true,
      }))
      return [...stored, ...workspace]
    }

    if (activeMatch.trigger === "#") {
      return sessions
        .filter((session) => !session.meta?.archived)
        .map((session) => ({
          id: `channel:${session.id}`,
          kind: "channel" as const,
          value: session.id,
          label: titleOf(session),
          subtitle: session.preview?.trim() || "Channel",
          group: "Channels",
        }))
    }

    return (skillsQuery.data ?? []).map((skill) => ({
      id: `skill:${skill.name}`,
      kind: "skill" as const,
      value: skill.name,
      label: skill.name,
      subtitle: skill.description || "Skill",
      group: "Skills",
    }))
  }, [activeMatch, sessions, skillsQuery.data, storedFilesQuery.data, workspaceFilesQuery.data])

  const filteredItems = useMemo(
    () => (activeMatch ? filterMentionItems(candidates, activeMatch.query) : []),
    [activeMatch, candidates],
  )

  const isOpen = activeMatch !== null
  const clampedIndex =
    filteredItems.length === 0 ? 0 : Math.min(selectedIndex, filteredItems.length - 1)

  useEffect(() => {
    setSelectedIndex(0)
  }, [activeMatch?.trigger, activeMatch?.query])

  useEffect(() => {
    onMenuOpenChange?.(isOpen)
  }, [isOpen, onMenuOpenChange])

  useEffect(() => {
    if (!isOpen || !listRef.current) return
    const activeEl = listRef.current.querySelector<HTMLElement>('[data-active="true"]')
    activeEl?.scrollIntoView({ block: "nearest" })
  }, [isOpen, clampedIndex])

  useEffect(() => {
    return editor.registerUpdateListener(({ editorState }) => {
      editorState.read(() => {
        const selection = $getSelection()
        if (!$isRangeSelection(selection) || !selection.isCollapsed()) {
          dismissedKeyRef.current = null
          setActiveMatch(null)
          return
        }
        const anchorNode = selection.anchor.getNode()
        if (!$isTextNode(anchorNode)) {
          dismissedKeyRef.current = null
          setActiveMatch(null)
          return
        }
        const textBeforeCaret = anchorNode.getTextContent().slice(0, selection.anchor.offset)
        const match = detectMentionTrigger(textBeforeCaret)
        if (!match) {
          dismissedKeyRef.current = null
          setActiveMatch(null)
          return
        }
        const signature = `${anchorNode.getKey()}:${match.startOffset}:${match.trigger}${match.query}`
        if (dismissedKeyRef.current === signature) {
          setActiveMatch(null)
          return
        }
        dismissedKeyRef.current = null
        setActiveMatch({ ...match, nodeKey: anchorNode.getKey() })
      })
    })
  }, [editor])

  const insertOption = useCallback(
    (option: MentionOption, match: ActiveMatch) => {
      editor.update(() => {
        const targetNode = $getNodeByKey(match.nodeKey)
        if (!$isTextNode(targetNode)) return
        const fullText = targetNode.getTextContent()
        const before = fullText.slice(0, match.startOffset)
        const after = fullText.slice(match.endOffset)

        const mentionNode = $createMentionNode({
          kind: option.kind,
          value: option.value,
          label: option.label,
          ...(option.fileId ? { fileId: option.fileId } : {}),
        })

        const trailingText = after.startsWith(" ") ? after : ` ${after}`
        const afterNode = $createTextNode(trailingText)

        if (before.length > 0) {
          targetNode.setTextContent(before)
          targetNode.insertAfter(mentionNode)
          mentionNode.insertAfter(afterNode)
        } else {
          targetNode.replace(mentionNode)
          mentionNode.insertAfter(afterNode)
        }

        const caretPos = after.startsWith(" ") ? 0 : 1
        afterNode.select(caretPos, caretPos)
      })
      dismissedKeyRef.current = null
      setActiveMatch(null)
    },
    [editor],
  )

  const stateRef = useRef({
    isOpen,
    activeMatch,
    filteredItems,
    clampedIndex,
    insertOption,
  })
  stateRef.current = {
    isOpen,
    activeMatch,
    filteredItems,
    clampedIndex,
    insertOption,
  }

  useEffect(() => {
    const unregisterDown = editor.registerCommand(
      KEY_ARROW_DOWN_COMMAND,
      (event) => {
        const { isOpen: open, filteredItems: items } = stateRef.current
        if (!open || items.length === 0) return false
        event?.preventDefault()
        setSelectedIndex((prev) => (prev + 1) % items.length)
        return true
      },
      COMMAND_PRIORITY_HIGH,
    )

    const unregisterUp = editor.registerCommand(
      KEY_ARROW_UP_COMMAND,
      (event) => {
        const { isOpen: open, filteredItems: items } = stateRef.current
        if (!open || items.length === 0) return false
        event?.preventDefault()
        setSelectedIndex((prev) => (prev - 1 + items.length) % items.length)
        return true
      },
      COMMAND_PRIORITY_HIGH,
    )

    const selectCurrent = (event: KeyboardEvent | null): boolean => {
      const { isOpen: open, activeMatch: match, filteredItems: items, clampedIndex: idx, insertOption: insert } =
        stateRef.current
      if (!open || !match || items.length === 0) return false
      const picked = items[idx]
      if (!picked) return false
      event?.preventDefault()
      insert(picked, match)
      return true
    }

    const unregisterEnter = editor.registerCommand(
      KEY_ENTER_COMMAND,
      (event) => selectCurrent(event),
      COMMAND_PRIORITY_HIGH,
    )

    const unregisterTab = editor.registerCommand(
      KEY_TAB_COMMAND,
      (event) => selectCurrent(event),
      COMMAND_PRIORITY_HIGH,
    )

    const unregisterEscape = editor.registerCommand(
      KEY_ESCAPE_COMMAND,
      (event) => {
        const { isOpen: open, activeMatch: match } = stateRef.current
        if (!open || !match) return false
        event?.preventDefault()
        dismissedKeyRef.current = `${match.nodeKey}:${match.startOffset}:${match.trigger}${match.query}`
        setActiveMatch(null)
        return true
      },
      COMMAND_PRIORITY_HIGH,
    )

    return () => {
      unregisterDown()
      unregisterUp()
      unregisterEnter()
      unregisterTab()
      unregisterEscape()
    }
  }, [editor])

  if (!activeMatch) return null

  return (
    <div
      data-mention-menu=""
      role="listbox"
      aria-label={TRIGGER_HEADING[activeMatch.trigger]}
      className="glass-menu absolute bottom-full left-0 z-30 mb-2 w-80 max-w-[calc(100vw-2rem)] overflow-hidden border border-hairline p-1"
    >
      <div className="flex items-center justify-between px-2 py-1 text-3xs font-medium uppercase tracking-wide text-muted">
        <span>{TRIGGER_HEADING[activeMatch.trigger]}</span>
        <span className="font-mono text-3xs opacity-75">
          {activeMatch.trigger}
          {activeMatch.query}
        </span>
      </div>

      <div ref={listRef} className="max-h-60 overflow-y-auto tk-scroll">
        {filteredItems.length === 0 ? (
          <div className="px-2.5 py-3 text-center text-footnote text-muted">
            {EMPTY_LABEL[activeMatch.trigger]}
          </div>
        ) : (
          filteredItems.map((item, idx) => {
            const active = idx === clampedIndex
            return (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={active}
                data-active={active ? "true" : undefined}
                onMouseDown={(event) => {
                  event.preventDefault()
                  insertOption(item, activeMatch)
                }}
                onMouseEnter={() => setSelectedIndex(idx)}
                className={cn(
                  "flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-footnote transition-colors duration-fast",
                  active
                    ? "bg-fill-ghost-selected text-primary"
                    : "text-secondary hover:bg-fill-ghost-hover hover:text-primary",
                )}
              >
                <span className="flex size-4 shrink-0 items-center justify-center text-secondary" aria-hidden="true">
                  {item.kind === "file" ? (
                    item.isWorkspaceFile ? (
                      <FileCode2 className="size-3.5" />
                    ) : (
                      <FileText className="size-3.5" />
                    )
                  ) : item.kind === "channel" ? (
                    <Hash className="size-3.5" />
                  ) : (
                    <Sparkles className="size-3.5" />
                  )}
                </span>
                <span className="min-w-0 max-w-[58%] shrink-0 truncate font-medium text-primary">
                  {item.kind === "skill" ? `/${item.label}` : item.label}
                </span>
                <span className="ms-auto min-w-0 truncate ps-2 text-caption text-muted" title={item.subtitle}>
                  {item.subtitle}
                </span>
              </button>
            )
          })
        )}
      </div>
    </div>
  )
}
