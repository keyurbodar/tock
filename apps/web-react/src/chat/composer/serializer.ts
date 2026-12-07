import {
  $getRoot,
  $isElementNode,
  $isLineBreakNode,
  $isTextNode,
  type EditorState,
  type LexicalEditor,
  type LexicalNode,
  type RootNode,
} from "lexical"
import type { PageDataPayload } from "@tock/artifact-runtime"
import { formatPageDataForPrompt } from "~/lib/page-data-codec"
import { $isMentionNode } from "./MentionNode"

export interface ComposerAttachmentRef {
  readonly id: string
  readonly name: string
  readonly mime: string
}

function serializeInlineNode(node: LexicalNode): string {
  if ($isMentionNode(node)) return node.exportText()
  if ($isLineBreakNode(node)) return "\n"
  if ($isTextNode(node)) return node.getTextContent()
  if ($isElementNode(node)) {
    return node.getChildren().map(serializeInlineNode).join("")
  }
  return node.getTextContent()
}

export function serializeRootNode(root: RootNode): string {
  const blocks: string[] = []
  for (const child of root.getChildren()) {
    blocks.push(serializeInlineNode(child))
  }
  return blocks.join("\n").replace(/[ \t]+\n/g, "\n").trim()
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
