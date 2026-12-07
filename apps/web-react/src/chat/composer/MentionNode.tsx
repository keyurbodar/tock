import type { JSX } from "react"
import {
  $applyNodeReplacement,
  DecoratorNode,
  type DOMConversionMap,
  type DOMExportOutput,
  type LexicalNode,
  type NodeKey,
  type SerializedLexicalNode,
  type Spread,
} from "lexical"
import { FileText, Hash, Sparkles } from "lucide-react"
import { formatMention } from "@tock/protocol"
import { cn } from "~/lib/utils"

export type ComposerMentionKind = "file" | "channel" | "skill"

export interface MentionPayload {
  readonly kind: ComposerMentionKind
  readonly value: string
  readonly label: string
  readonly fileId?: string
}

export type SerializedMentionNode = Spread<
  {
    readonly kind: ComposerMentionKind
    readonly value: string
    readonly label: string
    readonly fileId?: string
  },
  SerializedLexicalNode
>

export function formatComposerMention(payload: Pick<MentionPayload, "kind" | "value" | "label" | "fileId">): string {
  switch (payload.kind) {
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
    case "channel":
      return formatMention("channel", payload.value)
    case "skill":
      return formatMention("skill", payload.value)
    default: {
      const _exhaustive: never = payload.kind
      return _exhaustive
    }
  }
}

const PILL_STYLES: Record<ComposerMentionKind, string> = {
  file: "bg-tint-blue text-tint-blue border-hairline",
  channel: "bg-tint-orange text-tint-orange border-hairline",
  skill: "bg-tint-violet text-tint-violet border-hairline",
}

const SIGIL_BY_KIND: Record<ComposerMentionKind, "@" | "#" | "/"> = {
  file: "@",
  channel: "#",
  skill: "/",
}

function MentionPill({ kind, label }: { readonly kind: ComposerMentionKind; readonly label: string }) {
  const sigil = SIGIL_BY_KIND[kind]
  const displayLabel = label.startsWith(sigil) ? label.slice(1) : label
  return (
    <span
      data-mention=""
      data-mention-kind={kind}
      className={cn(
        "inline-flex max-w-60 items-center gap-1 rounded-chip border px-1.5 py-px align-baseline text-footnote font-medium leading-snug select-none",
        PILL_STYLES[kind],
      )}
    >
      {kind === "file" ? (
        <FileText className="size-3 shrink-0 opacity-80" aria-hidden="true" />
      ) : kind === "channel" ? (
        <Hash className="size-3 shrink-0 opacity-80" aria-hidden="true" />
      ) : (
        <Sparkles className="size-3 shrink-0 opacity-80" aria-hidden="true" />
      )}
      <span className="truncate">
        {sigil}
        {displayLabel}
      </span>
    </span>
  )
}

export class MentionNode extends DecoratorNode<JSX.Element> {
  __kind: ComposerMentionKind
  __value: string
  __label: string
  __fileId: string | undefined

  static override getType(): string {
    return "mention"
  }

  static override clone(node: MentionNode): MentionNode {
    return new MentionNode(node.__kind, node.__value, node.__label, node.__fileId, node.__key)
  }

  static override importJSON(serializedNode: SerializedMentionNode): MentionNode {
    return $createMentionNode({
      kind: serializedNode.kind,
      value: serializedNode.value,
      label: serializedNode.label,
      ...(serializedNode.fileId ? { fileId: serializedNode.fileId } : {}),
    })
  }

  static override importDOM(): DOMConversionMap | null {
    return null
  }

  constructor(kind: ComposerMentionKind, value: string, label: string, fileId?: string, key?: NodeKey) {
    super(key)
    this.__kind = kind
    this.__value = value
    this.__label = label
    this.__fileId = fileId
  }

  override exportJSON(): SerializedMentionNode {
    return {
      type: "mention",
      version: 1,
      kind: this.__kind,
      value: this.__value,
      label: this.__label,
      ...(this.__fileId ? { fileId: this.__fileId } : {}),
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
    dom.className = "inline-flex align-baseline mx-0.5"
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

  override decorate(): JSX.Element {
    return <MentionPill kind={this.__kind} label={this.__label} />
  }
}

export function $createMentionNode(payload: MentionPayload): MentionNode {
  return $applyNodeReplacement(new MentionNode(payload.kind, payload.value, payload.label, payload.fileId))
}

export function $isMentionNode(node: LexicalNode | null | undefined): node is MentionNode {
  return node instanceof MentionNode
}
