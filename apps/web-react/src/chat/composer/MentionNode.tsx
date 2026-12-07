import { useCallback, useEffect, type JSX, type MouseEvent } from "react"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import { useLexicalNodeSelection } from "@lexical/react/useLexicalNodeSelection"
import { mergeRegister } from "@lexical/utils"
import { formatMention, type MentionKind } from "@tock/protocol"
import {
  $applyNodeReplacement,
  $getNodeByKey,
  $getSelection,
  $isNodeSelection,
  COMMAND_PRIORITY_LOW,
  DecoratorNode,
  KEY_BACKSPACE_COMMAND,
  KEY_DELETE_COMMAND,
  type DOMConversionMap,
  type DOMExportOutput,
  type LexicalNode,
  type NodeKey,
  type SerializedLexicalNode,
  type Spread,
} from "lexical"
import { ContextChip } from "~/components/chat/ContextChip"

export type ComposerMentionKind = MentionKind | "link"

export interface MentionPayload {
  readonly kind: ComposerMentionKind
  readonly value: string
  readonly label: string
  readonly fileId?: string
  readonly sizeBytes?: number
  readonly tooltip?: string
}

export type SerializedMentionNode = Spread<
  {
    readonly kind: ComposerMentionKind
    readonly value: string
    readonly label: string
    readonly fileId?: string
    readonly sizeBytes?: number
    readonly tooltip?: string
  },
  SerializedLexicalNode
>

export function formatComposerMention(
  payload: Pick<MentionPayload, "kind" | "value" | "label" | "fileId">,
): string {
  switch (payload.kind) {
    case "link":
      return payload.value
    case "file": {
      if (payload.fileId) {
        const prefix = `${payload.fileId}/`
        const wireValue = payload.value.startsWith(prefix)
          ? payload.value
          : `${payload.fileId}/${payload.label || payload.value}`
        return formatMention("file", wireValue)
      }
      return formatMention("file", payload.value)
    }
    case "folder":
    case "channel":
    case "task":
    case "skill":
    case "helper":
    case "person":
    case "app":
    case "date":
      return formatMention(payload.kind, payload.value)
    default: {
      const _exhaustive: never = payload.kind
      return _exhaustive
    }
  }
}

function MentionChipDecorator({
  nodeKey,
  kind,
  value,
  label,
  sizeBytes,
  tooltip,
}: {
  readonly nodeKey: NodeKey
  readonly kind: ComposerMentionKind
  readonly value: string
  readonly label: string
  readonly sizeBytes?: number
  readonly tooltip?: string
}) {
  const [editor] = useLexicalComposerContext()
  const [isSelected, setSelected, clearSelection] = useLexicalNodeSelection(nodeKey)

  const handleDelete = useCallback(
    (event: KeyboardEvent | null): boolean => {
      if (!isSelected) return false
      const selection = $getSelection()
      if (!$isNodeSelection(selection)) return false
      const node = $getNodeByKey(nodeKey)
      if (!$isMentionNode(node)) return false
      event?.preventDefault()
      node.remove()
      return true
    },
    [isSelected, nodeKey],
  )

  useEffect(() => {
    return mergeRegister(
      editor.registerCommand(KEY_BACKSPACE_COMMAND, handleDelete, COMMAND_PRIORITY_LOW),
      editor.registerCommand(KEY_DELETE_COMMAND, handleDelete, COMMAND_PRIORITY_LOW),
    )
  }, [editor, handleDelete])

  const handleMouseDown = (event: MouseEvent<HTMLSpanElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    editor.focus()
    if (event.shiftKey) {
      setSelected(!isSelected)
    } else {
      clearSelection()
      setSelected(true)
    }
  }

  return (
    <span
      onMouseDown={handleMouseDown}
      data-mention-selected={isSelected ? "true" : undefined}
      className="inline-flex max-w-full align-baseline select-none"
    >
      <ContextChip
        kind={kind}
        value={value}
        label={label || undefined}
        sizeBytes={sizeBytes}
        tooltip={tooltip}
        selected={isSelected}
      />
    </span>
  )
}

export class MentionNode extends DecoratorNode<JSX.Element> {
  __kind: ComposerMentionKind
  __value: string
  __label: string
  __fileId: string | undefined
  __sizeBytes: number | undefined
  __tooltip: string | undefined

  static override getType(): string {
    return "mention"
  }

  static override clone(node: MentionNode): MentionNode {
    return new MentionNode(
      node.__kind,
      node.__value,
      node.__label,
      node.__fileId,
      node.__sizeBytes,
      node.__tooltip,
      node.__key,
    )
  }

  static override importJSON(serializedNode: SerializedMentionNode): MentionNode {
    return $createMentionNode({
      kind: serializedNode.kind,
      value: serializedNode.value,
      label: serializedNode.label,
      ...(serializedNode.fileId ? { fileId: serializedNode.fileId } : {}),
      ...(serializedNode.sizeBytes !== undefined ? { sizeBytes: serializedNode.sizeBytes } : {}),
      ...(serializedNode.tooltip ? { tooltip: serializedNode.tooltip } : {}),
    })
  }

  static override importDOM(): DOMConversionMap | null {
    return null
  }

  constructor(
    kind: ComposerMentionKind,
    value: string,
    label: string,
    fileId?: string,
    sizeBytes?: number,
    tooltip?: string,
    key?: NodeKey,
  ) {
    super(key)
    this.__kind = kind
    this.__value = value
    this.__label = label
    this.__fileId = fileId
    this.__sizeBytes = sizeBytes
    this.__tooltip = tooltip
  }

  override exportJSON(): SerializedMentionNode {
    return {
      type: "mention",
      version: 1,
      kind: this.__kind,
      value: this.__value,
      label: this.__label,
      ...(this.__fileId ? { fileId: this.__fileId } : {}),
      ...(this.__sizeBytes !== undefined ? { sizeBytes: this.__sizeBytes } : {}),
      ...(this.__tooltip ? { tooltip: this.__tooltip } : {}),
    }
  }

  exportText(): string {
    return formatComposerMention({
      kind: this.__kind,
      value: this.__value,
      label: this.__label,
      ...(this.__fileId ? { fileId: this.__fileId } : {}),
    })
  }

  override getTextContent(): string {
    return this.exportText()
  }

  override exportDOM(): DOMExportOutput {
    const element = document.createElement("span")
    element.setAttribute("data-mention", "")
    element.setAttribute("data-mention-kind", this.__kind)
    element.textContent = this.exportText()
    return { element }
  }

  override createDOM(): HTMLElement {
    const dom = document.createElement("span")
    dom.className = "inline-flex max-w-full align-baseline mx-0.5"
    return dom
  }

  override updateDOM(): false {
    return false
  }

  override isInline(): true {
    return true
  }

  override isKeyboardSelectable(): true {
    return true
  }

  getKind(): ComposerMentionKind {
    return this.__kind
  }

  getValue(): string {
    return this.__value
  }

  getLabel(): string {
    return this.__label
  }

  getFileId(): string | undefined {
    return this.__fileId
  }

  getSizeBytes(): number | undefined {
    return this.__sizeBytes
  }

  getTooltip(): string | undefined {
    return this.__tooltip
  }

  override decorate(): JSX.Element {
    return (
      <MentionChipDecorator
        nodeKey={this.__key}
        kind={this.__kind}
        value={this.__value}
        label={this.__label}
        sizeBytes={this.__sizeBytes}
        tooltip={this.__tooltip}
      />
    )
  }
}

export function $createMentionNode(payload: MentionPayload): MentionNode {
  return $applyNodeReplacement(
    new MentionNode(
      payload.kind,
      payload.value,
      payload.label,
      payload.fileId,
      payload.sizeBytes,
      payload.tooltip,
    ),
  )
}

export function $isMentionNode(node: LexicalNode | null | undefined): node is MentionNode {
  return node instanceof MentionNode
}
