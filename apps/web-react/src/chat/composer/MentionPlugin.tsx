import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { $isCodeNode } from "@lexical/code"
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
import {
  Bot,
  CheckCircle2,
  FileCode2,
  FileText,
  Folder,
  Hash,
  Plug,
  Sparkles,
} from "lucide-react"
import { KNOWN_APPS, KNOWN_HELPERS } from "~/components/chat/ContextChip"
import { cn } from "~/lib/utils"
import { titleOf, useSessions } from "~/state/app-store"
import {
  useSkillsQuery,
  useStoredFilesQuery,
  useTasksQuery,
  useWorkspaceFilesQuery,
} from "~/state/queries"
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
  readonly sizeBytes?: number
  readonly isWorkspaceFile?: boolean
}

interface ActiveMatch extends MentionTriggerMatch {
  readonly nodeKey: string
}

interface GroupedMentionSection {
  readonly group: string
  readonly items: readonly { readonly option: MentionOption; readonly flatIndex: number }[]
}

const TRIGGER_RE = /(?:^|[\s(])([@#/])([^\s]*)$/
const MAX_MENTION_RESULTS = 16

const UNFILTERED_GROUP_CAPS: Readonly<Record<string, number>> = {
  Helpers: 4,
  Files: 6,
  Folders: 4,
  Apps: 6,
  Channels: 8,
  Tasks: 6,
  Skills: 12,
}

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

export function extractWorkspaceFolders(paths: readonly string[]): string[] {
  const folders = new Set<string>()
  for (const rawPath of paths) {
    const normalized = rawPath.replace(/^\/+|\/+$/g, "")
    if (!normalized) continue
    const parts = normalized.split("/").filter(Boolean)
    for (let i = 1; i < parts.length; i += 1) {
      folders.add(parts.slice(0, i).join("/"))
    }
  }
  return Array.from(folders).sort((a, b) => a.localeCompare(b))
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
    const groupLower = item.group.toLowerCase()
    if (labelLower.startsWith(needle) || valueLower.startsWith(needle)) {
      prefixMatches.push(item)
    } else if (
      labelLower.includes(needle) ||
      subtitleLower.includes(needle) ||
      valueLower.includes(needle) ||
      groupLower.includes(needle)
    ) {
      substringMatches.push(item)
    }
  }

  return [...prefixMatches, ...substringMatches].slice(0, maxResults)
}

function balanceUnfilteredCandidates(items: readonly MentionOption[]): MentionOption[] {
  const counts = new Map<string, number>()
  const out: MentionOption[] = []
  for (const item of items) {
    const cap = UNFILTERED_GROUP_CAPS[item.group] ?? 6
    const used = counts.get(item.group) ?? 0
    if (used >= cap) continue
    counts.set(item.group, used + 1)
    out.push(item)
  }
  return out
}

function groupMentionOptions(items: readonly MentionOption[]): {
  readonly sections: readonly GroupedMentionSection[]
  readonly flat: readonly MentionOption[]
} {
  const bucketMap = new Map<string, MentionOption[]>()
  for (const item of items) {
    const existing = bucketMap.get(item.group)
    if (existing) {
      existing.push(item)
    } else {
      bucketMap.set(item.group, [item])
    }
  }

  const flat: MentionOption[] = []
  const sections: GroupedMentionSection[] = []
  for (const [group, groupItems] of bucketMap) {
    const indexed = groupItems.map((option) => {
      const flatIndex = flat.length
      flat.push(option)
      return { option, flatIndex }
    })
    sections.push({ group, items: indexed })
  }
  return { sections, flat }
}

function basenameOf(path: string): string {
  const normalized = path.replace(/\/+$/, "")
  const slash = normalized.lastIndexOf("/")
  return slash >= 0 ? normalized.slice(slash + 1) : normalized
}

function OptionIcon({ item }: { readonly item: MentionOption }) {
  switch (item.kind) {
    case "helper":
      return <Bot className="size-3.5" />
    case "file":
      return item.isWorkspaceFile ? (
        <FileCode2 className="size-3.5" />
      ) : (
        <FileText className="size-3.5" />
      )
    case "folder":
      return <Folder className="size-3.5" />
    case "app":
      return <Plug className="size-3.5" />
    case "channel":
      return <Hash className="size-3.5" />
    case "task":
      return <CheckCircle2 className="size-3.5" />
    case "skill":
      return <Sparkles className="size-3.5" />
    default:
      return <FileText className="size-3.5" />
  }
}

const TRIGGER_HEADING: Record<MentionTriggerChar, string> = {
  "@": "Mention",
  "#": "Channels & Tasks",
  "/": "Skills",
}

const EMPTY_LABEL: Record<MentionTriggerChar, string> = {
  "@": "No matching helpers, files, folders, or apps",
  "#": "No matching channels or tasks",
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
  const tasksQuery = useTasksQuery()
  const skillsQuery = useSkillsQuery()
  const sessions = useSessions()

  const candidates = useMemo<readonly MentionOption[]>(() => {
    if (!activeMatch) return []

    if (activeMatch.trigger === "@") {
      const helpers: MentionOption[] = Object.entries(KNOWN_HELPERS).map(([id, info]) => ({
        id: `helper:${id}`,
        kind: "helper",
        value: id,
        label: info.label,
        subtitle: info.note,
        group: "Helpers",
      }))

      const storedFiles: MentionOption[] = (storedFilesQuery.data ?? []).map((file) => ({
        id: `file:${file.id}`,
        kind: "file",
        fileId: file.id,
        sizeBytes: typeof file.size === "number" && file.size > 0 ? file.size : undefined,
        value: `${file.id}/${file.name}`,
        label: file.name,
        subtitle: file.meta || formatFileSize(file.size),
        group: "Files",
      }))

      const workspaceEntries = workspaceFilesQuery.data ?? []
      const workspaceFiles: MentionOption[] = workspaceEntries.map((entry) => ({
        id: `workspace:${entry.path}`,
        kind: "file",
        sizeBytes: entry.size > 0 ? entry.size : undefined,
        value: entry.path,
        label: basenameOf(entry.path) || entry.path,
        subtitle: entry.size > 0 ? `${entry.path} · ${formatFileSize(entry.size)}` : entry.path,
        group: "Files",
        isWorkspaceFile: true,
      }))

      const folders: MentionOption[] = extractWorkspaceFolders(
        workspaceEntries.map((entry) => entry.path),
      ).map((folderPath) => ({
        id: `folder:${folderPath}`,
        kind: "folder",
        value: folderPath,
        label: basenameOf(folderPath) || folderPath,
        subtitle: folderPath,
        group: "Folders",
      }))

      const apps: MentionOption[] = Object.entries(KNOWN_APPS).map(([id, app]) => ({
        id: `app:${id}`,
        kind: "app",
        value: id,
        label: app.label,
        subtitle: app.note,
        group: "Apps",
      }))

      return [...helpers, ...storedFiles, ...workspaceFiles, ...folders, ...apps]
    }

    if (activeMatch.trigger === "#") {
      const channels: MentionOption[] = sessions
        .filter((session) => !session.meta?.archived)
        .map((session) => ({
          id: `channel:${session.id}`,
          kind: "channel" as const,
          value: session.id,
          label: titleOf(session),
          subtitle: session.preview?.trim() || "Channel",
          group: "Channels",
        }))

      const tasks: MentionOption[] = (tasksQuery.data ?? [])
        .filter((task) => !task.resolved)
        .map((task) => ({
          id: `task:${task.id}`,
          kind: "task" as const,
          value: task.id,
          label: task.title,
          subtitle: task.note || task.status,
          group: "Tasks",
        }))

      return [...channels, ...tasks]
    }

    return (skillsQuery.data ?? []).map((skill) => ({
      id: `skill:${skill.name}`,
      kind: "skill" as const,
      value: skill.name,
      label: skill.name,
      subtitle: skill.description || "Skill",
      group: "Skills",
    }))
  }, [
    activeMatch,
    sessions,
    skillsQuery.data,
    storedFilesQuery.data,
    tasksQuery.data,
    workspaceFilesQuery.data,
  ])

  const { sections, flat: filteredItems } = useMemo(() => {
    if (!activeMatch) return { sections: [], flat: [] }
    const matched =
      activeMatch.query.trim().length === 0
        ? balanceUnfilteredCandidates(candidates)
        : filterMentionItems(candidates, activeMatch.query)
    return groupMentionOptions(matched)
  }, [activeMatch, candidates])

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
        if (
          !$isTextNode(anchorNode) ||
          anchorNode.hasFormat("code") ||
          anchorNode.getParents().some($isCodeNode)
        ) {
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
          ...(option.sizeBytes !== undefined ? { sizeBytes: option.sizeBytes } : {}),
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
      const {
        isOpen: open,
        activeMatch: match,
        filteredItems: items,
        clampedIndex: idx,
        insertOption: insert,
      } = stateRef.current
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

  const showGroupHeaders = sections.length > 1 || activeMatch.trigger !== "/"

  return (
    <div
      data-mention-menu=""
      role="listbox"
      aria-label={TRIGGER_HEADING[activeMatch.trigger]}
      className="glass-menu absolute bottom-full left-0 z-30 mb-2 w-84 max-w-[calc(100vw-2rem)] overflow-hidden border border-hairline p-1"
    >
      <div className="flex items-center justify-between px-2 py-1 text-3xs font-medium uppercase tracking-wide text-muted">
        <span>{TRIGGER_HEADING[activeMatch.trigger]}</span>
        <span className="font-mono text-3xs opacity-75">
          {activeMatch.trigger}
          {activeMatch.query}
        </span>
      </div>

      <div ref={listRef} className="max-h-68 overflow-y-auto tk-scroll">
        {filteredItems.length === 0 ? (
          <div className="px-2.5 py-3 text-center text-footnote text-muted">
            {EMPTY_LABEL[activeMatch.trigger]}
          </div>
        ) : (
          sections.map((section, sectionIdx) => (
            <div key={section.group} role="group" aria-label={section.group}>
              {showGroupHeaders ? (
                <div
                  className={cn(
                    "px-2 py-1 text-3xs font-medium text-muted",
                    sectionIdx > 0 && "mt-1 border-t border-hairline pt-1.5",
                  )}
                >
                  {section.group}
                </div>
              ) : null}
              {section.items.map(({ option, flatIndex }) => {
                const active = flatIndex === clampedIndex
                return (
                  <button
                    key={option.id}
                    type="button"
                    role="option"
                    aria-selected={active}
                    data-active={active ? "true" : undefined}
                    onMouseDown={(event) => {
                      event.preventDefault()
                      insertOption(option, activeMatch)
                    }}
                    onMouseEnter={() => setSelectedIndex(flatIndex)}
                    className={cn(
                      "flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-footnote transition-colors duration-fast",
                      active
                        ? "bg-fill-ghost-selected text-primary"
                        : "text-secondary hover:bg-fill-ghost-hover hover:text-primary",
                    )}
                  >
                    <span
                      className="flex size-4 shrink-0 items-center justify-center text-secondary"
                      aria-hidden="true"
                    >
                      <OptionIcon item={option} />
                    </span>
                    <span className="min-w-0 max-w-[58%] shrink-0 truncate font-medium text-primary">
                      {option.kind === "skill" ? `/${option.label}` : option.label}
                    </span>
                    <span
                      className="ms-auto min-w-0 truncate ps-2 text-caption text-muted"
                      title={option.subtitle}
                    >
                      {option.subtitle}
                    </span>
                  </button>
                )
              })}
            </div>
          ))
        )}
      </div>
    </div>
  )
}
