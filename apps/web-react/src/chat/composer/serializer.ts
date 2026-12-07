import { $isCodeNode, type CodeNode } from "@lexical/code"
import { $isAutoLinkNode, $isLinkNode } from "@lexical/link"
import { $isListItemNode, $isListNode, type ListNode } from "@lexical/list"
import { $isHeadingNode, $isQuoteNode, type HeadingNode, type QuoteNode } from "@lexical/rich-text"
import type { PageDataPayload } from "@tock/artifact-runtime"
import {
  $getRoot,
  $isElementNode,
  $isLineBreakNode,
  $isParagraphNode,
  $isTextNode,
  type EditorState,
  type LexicalEditor,
  type LexicalNode,
  type RootNode,
  type TextNode,
} from "lexical"
import { formatPageDataForPrompt } from "~/lib/page-data-codec"
import { $isMentionNode } from "./MentionNode"

export interface ComposerAttachmentRef {
  readonly id: string
  readonly name: string
  readonly mime: string
}

function wrapInlineCode(text: string): string {
  let fence = "`"
  while (text.includes(fence)) {
    fence += "`"
  }
  const needsPad =
    (fence.length > 1 && (text.startsWith("`") || text.endsWith("`"))) ||
    (text.startsWith("`") || text.endsWith("`"))
  return needsPad ? `${fence} ${text} ${fence}` : `${fence}${text}${fence}`
}

function serializeTextNode(node: TextNode): string {
  const raw = node.getTextContent()
  if (!raw) return ""

  const isCode = node.hasFormat("code")
  const isStrike = node.hasFormat("strikethrough")
  const isItalic = node.hasFormat("italic")
  const isBold = node.hasFormat("bold")

  if (!isCode && !isStrike && !isItalic && !isBold) {
    return raw
  }

  if (isCode && !isStrike && !isItalic && !isBold) {
    return wrapInlineCode(raw)
  }

  const parts = /^(\s*)([\s\S]*?)(\s*)$/.exec(raw)
  const lead = parts?.[1] ?? ""
  const core = parts?.[2] ?? ""
  const trail = parts?.[3] ?? ""

  if (!core) return raw

  let formatted = isCode ? wrapInlineCode(core) : core
  if (isStrike) formatted = `~~${formatted}~~`
  if (isItalic) formatted = `*${formatted}*`
  if (isBold) formatted = `**${formatted}**`

  return `${lead}${formatted}${trail}`
}

function serializeInlineNode(node: LexicalNode): string {
  if ($isMentionNode(node)) return node.exportText()
  if ($isLineBreakNode(node)) return "\n"
  if ($isLinkNode(node) || $isAutoLinkNode(node)) {
    const url = node.getURL()
    const label = node.getChildren().map(serializeInlineNode).join("")
    if (!label || label === url) return url
    return `[${label}](${url})`
  }
  if ($isTextNode(node)) return serializeTextNode(node)
  if ($isElementNode(node)) {
    return node.getChildren().map(serializeInlineNode).join("")
  }
  return node.getTextContent()
}

function serializeHeadingNode(node: HeadingNode): string {
  const level = Math.min(6, Math.max(1, Number(node.getTag().slice(1)) || 1))
  const content = node.getChildren().map(serializeInlineNode).join("")
  return `${"#".repeat(level)} ${content}`.trimEnd()
}

function serializeCodeNode(node: CodeNode): string {
  const lang = node.getLanguage() ?? ""
  const rawCode = node.getTextContent()
  let fence = "```"
  while (rawCode.includes(fence)) {
    fence += "`"
  }
  return rawCode.length > 0 ? `${fence}${lang}\n${rawCode}\n${fence}` : `${fence}${lang}\n${fence}`
}

function serializeListNode(node: ListNode, depth = 0): string {
  const indent = "  ".repeat(depth)
  const listType = node.getListType()
  let numberIndex = node.getStart()
  const lines: string[] = []

  for (const child of node.getChildren()) {
    if ($isListNode(child)) {
      lines.push(serializeListNode(child, depth + 1))
      continue
    }

    if ($isListItemNode(child)) {
      const itemChildren = child.getChildren()
      if (itemChildren.length > 0 && itemChildren.every($isListNode)) {
        for (const nested of itemChildren) {
          lines.push(serializeListNode(nested, depth + 1))
        }
        continue
      }

      const inlineParts: string[] = []
      const nestedLists: ListNode[] = []
      for (const itemChild of itemChildren) {
        if ($isListNode(itemChild)) {
          nestedLists.push(itemChild)
        } else {
          inlineParts.push(serializeInlineNode(itemChild))
        }
      }

      let prefix: string
      if (listType === "number") {
        prefix = `${indent}${numberIndex}. `
        numberIndex += 1
      } else if (listType === "check") {
        prefix = `${indent}- [${child.getChecked() ? "x" : " "}] `
      } else {
        prefix = `${indent}- `
      }

      const content = inlineParts.join("").replace(/\n/g, `\n${indent}  `)
      lines.push(`${prefix}${content}`.trimEnd())

      for (const nested of nestedLists) {
        lines.push(serializeListNode(nested, depth + 1))
      }
      continue
    }

    lines.push(`${indent}- ${serializeInlineNode(child)}`.trimEnd())
  }

  return lines.join("\n")
}

function isBlockNode(node: LexicalNode): boolean {
  return (
    $isParagraphNode(node) ||
    $isHeadingNode(node) ||
    $isQuoteNode(node) ||
    $isListNode(node) ||
    $isCodeNode(node)
  )
}

function serializeQuoteNode(node: QuoteNode): string {
  const children = node.getChildren()
  const content = children.some(isBlockNode)
    ? children.map((child) => serializeBlockNode(child).text).join("\n")
    : children.map(serializeInlineNode).join("")

  return content
    .split("\n")
    .map((line) => (line.length > 0 ? `> ${line}` : ">"))
    .join("\n")
}

function serializeBlockNode(node: LexicalNode): {
  readonly text: string
  readonly isQuote: boolean
  readonly isCode: boolean
} {
  if ($isCodeNode(node)) {
    return { text: serializeCodeNode(node), isQuote: false, isCode: true }
  }
  if ($isHeadingNode(node)) {
    return { text: serializeHeadingNode(node), isQuote: false, isCode: false }
  }
  if ($isQuoteNode(node)) {
    return { text: serializeQuoteNode(node), isQuote: true, isCode: false }
  }
  if ($isListNode(node)) {
    return { text: serializeListNode(node), isQuote: false, isCode: false }
  }
  return { text: serializeInlineNode(node), isQuote: false, isCode: false }
}

export function serializeRootNode(root: RootNode): string {
  const blocks = root.getChildren().map((child) => {
    const serialized = serializeBlockNode(child)
    return serialized.isCode
      ? serialized
      : { ...serialized, text: serialized.text.replace(/[ \t]+(?=\n|$)/g, "") }
  })

  if (blocks.length === 0) return ""

  let output = ""
  for (let i = 0; i < blocks.length; i += 1) {
    const current = blocks[i]!
    if (i > 0) {
      const previous = blocks[i - 1]!
      const separator = previous.isQuote && !current.isQuote && current.text.length > 0 ? "\n\n" : "\n"
      output += separator
    }
    output += current.text
  }

  return output.trim()
}

export function serializeLexicalState(editorState: EditorState): string {
  return editorState.read(() => serializeRootNode($getRoot()))
}

export function serializeEditorState(editor: LexicalEditor): string {
  return serializeLexicalState(editor.getEditorState())
}

export function hasComposerContent(
  text: string,
  attachments?: readonly unknown[],
  hasPageData = false,
): boolean {
  if (text.trim().length > 0) return true
  if (attachments && attachments.length > 0) return true
  return hasPageData
}

export function formatAttachmentLink(file: { readonly id: string; readonly name: string }): string {
  const escapedName = file.name.replace(/[[\]*_`\\]/g, "\\$&")
  return `[${escapedName}](tock-file:${file.id})`
}

export function appendAttachmentLinks(
  text: string,
  files: readonly { readonly id: string; readonly name: string }[],
): string {
  const trimmed = text.trim()
  if (files.length === 0) return trimmed
  const links = files
    .filter((file) => !isFileAlreadyReferenced(trimmed, file.id))
    .map(formatAttachmentLink)
  if (links.length === 0) return trimmed
  return trimmed ? `${trimmed}\n\n${links.join("\n")}` : links.join("\n")
}

function isFileAlreadyReferenced(text: string, fileId: string): boolean {
  if (!text) return false
  if (text.includes(`(tock-file:${fileId})`)) return true
  if (text.includes(`@file:${fileId}/`) || text.includes(`@file:"${fileId}/`)) return true
  return false
}

export function composeOutgoingText(input: {
  readonly text: string
  readonly attachments?: readonly { readonly id: string; readonly name: string }[]
  readonly pageData?: PageDataPayload | null
}): string {
  const body = appendAttachmentLinks(input.text, input.attachments ?? [])
  if (!input.pageData) return body
  const prefix = `[Page data]\n${formatPageDataForPrompt(input.pageData)}`
  return body ? `${prefix}\n\n${body}` : prefix
}
