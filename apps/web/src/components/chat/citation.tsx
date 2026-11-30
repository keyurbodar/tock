import type { JSX } from "@solidjs/web"
import { createSignal, Show } from "solid-js"
import { Portal } from "@solidjs/web"
import { ASSISTANT_CITATION_MAX_COMMENT_LENGTH, ASSISTANT_CITATION_MAX_TEXT_LENGTH, type AssistantCitation } from "@tock/client/contracts/assistantCitations"
import { assistantCitationLabel } from "@tock/client/shared/assistantCitations"
import { Button } from "~/components/ui/button"
import { Textarea } from "~/components/ui/field"
import { Icon } from "~/components/ui/icon"

const flat = (text: string) => text.replace(/\s+/g, " ")

/**
 * t3code:apps/web/src/components/chat/AssistantCitationChip.tsx AssistantCitationEmbed (its ResponseCard): the passage a
 * message cites, with its context, inside your bubble. It goes to the source; the comment follows as text.
 */
export function CitationEmbed(props: { citation: AssistantCitation; href: string; leading: boolean; trailing: boolean; onOpen: () => void }) {
  const wholeResponse = () => props.citation.prefix === "" && props.citation.suffix === ""
  return (
    <span class={"block" + (!props.leading ? " mt-[0.65rem]" : "") + (!props.trailing ? " mb-[0.65rem]" : "")}>
      <a
        href={props.href}
        data-thread-find-ignore
        aria-label={`Go to quoted response: ${assistantCitationLabel({ ...props.citation, comment: undefined })}`}
        class="block min-w-0 rounded-lg bg-black/10 px-2.5 py-1.5 text-start text-sm text-muted-foreground! no-underline! wrap-break-word hover:bg-black/14 focus-visible:outline-2 focus-visible:outline-ring dark:bg-black/35 dark:hover:bg-black/50"
        onClick={(event) => {
          if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
          event.preventDefault()
          props.onOpen()
        }}
      >
        <span class="line-clamp-2" dir="auto">
          <Show when={!wholeResponse()} fallback={flat(props.citation.text)}>
            {props.citation.prefix ? `…${flat(props.citation.prefix)}` : null}
            <mark class="rounded-sm bg-foreground/12 px-0.5 text-foreground">{flat(props.citation.text)}</mark>
            {props.citation.suffix ? `${flat(props.citation.suffix)}…` : null}
          </Show>
        </span>
      </a>
      <Show when={props.citation.comment}>
        {(comment) => (
          <span class="mt-1.5 block whitespace-pre-wrap" dir="auto">
            {comment()}
          </span>
        )}
      </Show>
    </span>
  )
}

/** t3code:apps/web/src/components/chat/AssistantSelectionToolbar.tsx: the Cite button over a selection in a response. */
export function CiteButton(props: { text: string; x: number; y: number; ref?: (el: HTMLButtonElement) => void; onCite: () => void; onDismiss: () => void }) {
  const tooLong = () => props.text.length > ASSISTANT_CITATION_MAX_TEXT_LENGTH
  return (
    <Portal>
      <Button
        ref={props.ref}
        size="xs"
        variant="glass"
        disabled={tooLong()}
        aria-label={tooLong() ? "Selection is too long to cite" : "Cite selection in composer"}
        class="fixed z-50 max-w-[calc(100vw-1rem)]"
        style={{ left: `${props.x}px`, top: `${props.y}px` }}
        onPointerDown={(event: PointerEvent) => event.preventDefault()}
        onClick={() => props.onCite()}
        onKeyDown={(event: KeyboardEvent) => {
          event.stopPropagation()
          if (event.key === "Escape" && !event.isComposing) {
            event.preventDefault()
            props.onDismiss()
          }
        }}
      >
        <Icon name="quotes" class="!size-3.5" />
        {tooLong() ? "Shorten selection" : "Cite"}
      </Button>
    </Portal>
  )
}

/**
 * t3code:apps/web/src/components/chat/AssistantCitationCommentEditor.tsx: the citation's optional comment. Enter saves,
 * Command/Ctrl+Enter saves and sends, Shift+Enter is a new line, Escape cancels. t3code's dictation controls are not
 * ported (Tock has no speech input).
 */
export function CitationCommentEditor(props: { comment?: string; onSubmit: (comment: string) => void; onSubmitAndSend: (comment: string) => void; onCancel: () => void; onDraftChange?: (comment: string) => void }): JSX.Element {
  const [comment, setComment] = createSignal(props.comment ?? "")
  const tooLong = () => comment().length > ASSISTANT_CITATION_MAX_COMMENT_LENGTH
  const update = (text: string) => {
    setComment(text)
    props.onDraftChange?.(text)
  }
  const submit = () => !tooLong() && props.onSubmit(comment())
  return (
    <div
      data-citation-comment-editor="true"
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.isComposing || event.keyCode === 229) return
        if (event.key === "Escape") {
          event.preventDefault()
          props.onCancel()
        }
      }}
    >
      <Textarea
        bare
        ref={(el: HTMLTextAreaElement) => requestAnimationFrame(() => (el.focus({ preventScroll: true }), el.setSelectionRange(el.value.length, el.value.length)))}
        aria-label="Comment on selected text"
        aria-description="Enter to save the citation comment; Command/Ctrl+Enter to save and send; Shift+Enter for a new line."
        aria-invalid={tooLong() ? "true" : undefined}
        placeholder="Add an optional comment..."
        rows={2}
        dir="auto"
        class="field-sizing-content block max-h-40 min-h-16 w-full resize-none bg-transparent px-1 py-1.5 text-base outline-none placeholder:text-muted-foreground sm:text-sm"
        value={comment()}
        onValueChange={(value: string) => update(value)}
        onKeyDown={(event: KeyboardEvent) => {
          if (event.key === "Enter" && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
            event.preventDefault()
            if (tooLong()) return
            if (event.metaKey || event.ctrlKey) props.onSubmitAndSend(comment())
            else submit()
          }
        }}
      />
      <Show when={tooLong()}>
        <p role="status" class="pt-1 text-xs text-destructive">
          Comments can contain up to {ASSISTANT_CITATION_MAX_COMMENT_LENGTH.toLocaleString()} characters.
        </p>
      </Show>
      <div class="mt-2 flex flex-wrap items-center justify-end gap-2">
        <div class="flex gap-2">
          <Button variant="outline" size="xs" tabindex={-1} onPointerDown={(event: PointerEvent) => event.preventDefault()} onClick={() => props.onCancel()}>
            Cancel
          </Button>
          <Button size="xs" disabled={tooLong()} onPointerDown={(event: PointerEvent) => event.preventDefault()} onClick={() => submit()}>
            {tooLong() ? "Shorten comment" : "Save"}
          </Button>
        </div>
      </div>
    </div>
  )
}
