import { useEffect } from "react"
import { $isCodeNode } from "@lexical/code"
import { $isAutoLinkNode, $isLinkNode } from "@lexical/link"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import {
  $createTextNode,
  $getNodeByKey,
  $getSelection,
  $insertNodes,
  $isRangeSelection,
  $isTextNode,
  COMMAND_PRIORITY_NORMAL,
  HISTORIC_TAG,
  PASTE_COMMAND,
  type LexicalNode,
} from "lexical"
import { $createMentionNode } from "./MentionNode"

const URL_TYPED_RE = /(?:^|\s)((?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s\ufffc]*)?)\s$/i
const TRAILING_PUNCT_RE = /[.,;:!?)'"]+$/
const BARE_URL_RE = /^https?:\/\/[^\s]+$/i

export const PROGRAMMATIC_EDIT_TAG = "tock-programmatic"
const AUTO_LINK_CHIP_TAG = "tock-auto-link-chip"

export interface TypedUrlMatch {
  readonly start: number
  readonly end: number
  readonly href: string
  readonly caretAfterOffset: number
}

/** Normalize a typed or pasted URL, returning null when it is not a valid http(s) web address. */
export function linkHref(typed: string): string | null {
  try {
    const url = new URL(/^https?:\/\//i.test(typed) ? typed : `https://${typed}`)
    if (url.protocol !== "http:" && url.protocol !== "https:") return null
    return url.href.replace(/\/$/, url.pathname === "/" && !typed.endsWith("/") ? "" : "/")
  } catch {
    return null
  }
}

/** Detect a URL followed by a trailing space right before the caret (matching apps/web `linkTyped`). */
export function extractTypedUrl(textBeforeCaret: string): TypedUrlMatch | null {
  const match = URL_TYPED_RE.exec(textBeforeCaret)
  if (!match) return null
  const raw = match[1]
  if (!raw) return null
  const typed = raw.replace(TRAILING_PUNCT_RE, "")
  if (!typed) return null
  const href = linkHref(typed)
  if (!href) return null
  const trailingPunctLen = raw.length - typed.length
  const end = textBeforeCaret.length - 1 - trailingPunctLen
  const start = end - typed.length
  if (start < 0 || end <= start) return null
  return {
    start,
    end,
    href,
    caretAfterOffset: trailingPunctLen + 1,
  }
}

/** Parse a pasted bare http(s) URL (ignoring multi-word text or non-http schemes). */
export function parseBareUrl(text: string): string | null {
  const trimmed = text.trim()
  if (!trimmed || !BARE_URL_RE.test(trimmed)) return null
  return linkHref(trimmed)
}

function $isInsideCodeOrLink(node: LexicalNode): boolean {
  if ($isTextNode(node) && node.hasFormat("code")) return true
  for (const parent of node.getParents()) {
    if ($isCodeNode(parent) || $isLinkNode(parent) || $isAutoLinkNode(parent)) {
      return true
    }
  }
  return false
}

export function AutoLinkChipPlugin() {
  const [editor] = useLexicalComposerContext()

  useEffect(() => {
    const unregisterUpdate = editor.registerUpdateListener(({ editorState, dirtyLeaves, tags }) => {
      if (dirtyLeaves.size === 0) return
      if (tags.has(HISTORIC_TAG) || tags.has(PROGRAMMATIC_EDIT_TAG) || tags.has(AUTO_LINK_CHIP_TAG)) return
      if (editor.isComposing()) return

      let pending: (TypedUrlMatch & { readonly nodeKey: string }) | null = null

      editorState.read(() => {
        const selection = $getSelection()
        if (!$isRangeSelection(selection) || !selection.isCollapsed()) return
        const anchorNode = selection.anchor.getNode()
        if (!$isTextNode(anchorNode) || $isInsideCodeOrLink(anchorNode)) return
        const textBeforeCaret = anchorNode.getTextContent().slice(0, selection.anchor.offset)
        const match = extractTypedUrl(textBeforeCaret)
        if (!match) return
        pending = { ...match, nodeKey: anchorNode.getKey() }
      })

      if (!pending) return
      const target: TypedUrlMatch & { readonly nodeKey: string } = pending

      editor.update(
        () => {
          const textNode = $getNodeByKey(target.nodeKey)
          if (!$isTextNode(textNode) || $isInsideCodeOrLink(textNode)) return
          const fullText = textNode.getTextContent()
          const before = fullText.slice(0, target.start)
          const after = fullText.slice(target.end)

          const chip = $createMentionNode({
            kind: "link",
            value: target.href,
            label: "",
          })
          const afterNode = $createTextNode(after)

          if (before.length > 0) {
            textNode.setTextContent(before)
            textNode.insertAfter(chip)
            chip.insertAfter(afterNode)
          } else {
            textNode.replace(chip)
            chip.insertAfter(afterNode)
          }

          const caretPos = Math.min(target.caretAfterOffset, after.length)
          afterNode.select(caretPos, caretPos)
        },
        { tag: AUTO_LINK_CHIP_TAG },
      )
    })

    const unregisterPaste = editor.registerCommand(
      PASTE_COMMAND,
      (event) => {
        if (!(event instanceof ClipboardEvent)) return false
        const clipboard = event.clipboardData
        if (!clipboard) return false
        if (clipboard.files && clipboard.files.length > 0) return false
        const plain = clipboard.getData("text/plain")
        const href = parseBareUrl(plain)
        if (!href) return false

        const selection = $getSelection()
        if (!$isRangeSelection(selection)) return false
        if ($isInsideCodeOrLink(selection.anchor.getNode())) return false

        event.preventDefault()
        const chip = $createMentionNode({
          kind: "link",
          value: href,
          label: "",
        })
        const space = $createTextNode(" ")
        $insertNodes([chip, space])
        space.select(1, 1)
        return true
      },
      COMMAND_PRIORITY_NORMAL,
    )

    return () => {
      unregisterUpdate()
      unregisterPaste()
    }
  }, [editor])

  return null
}
