import { createSignal, For, Show } from "solid-js"
import { cn } from "~/lib/utils"
import type { JSX } from "@solidjs/web"
import { Icon } from "~/components/ui/icon"
import { iconUrl } from "~/chat/link"

/**
 * t3code:apps/web/src/components/chat/MarkdownExternalLink.tsx: the favicon in front of a web link, its first characters
 * kept with it on one line, and long words breakable. Favicons come through Tock's worker (iconUrl) instead of Google's,
 * and the fallback is Tock's globe.
 */
const MARKDOWN_LINK_FAVICON_CLASS_NAME = "inline-block size-[14px] [vertical-align:-0.125em]"

const failedFaviconHosts = new Set<string>()

function MarkdownLinkFavicon(props: { host: string }) {
  const [failed, setFailed] = createSignal(failedFaviconHosts.has(props.host))
  return (
    <span class="ms-[0.25em] me-[0.2em]" aria-hidden="true">
      <Show when={!failed()} fallback={<Icon name="globe" class={MARKDOWN_LINK_FAVICON_CLASS_NAME} />}>
        <img
          src={iconUrl(props.host)}
          alt=""
          loading="lazy"
          draggable={false}
          class={cn(MARKDOWN_LINK_FAVICON_CLASS_NAME, "rounded-sm")}
          onError={() => {
            failedFaviconHosts.add(props.host)
            setFailed(true)
          }}
        />
      </Show>
    </span>
  )
}

function leadingExternalLinkTextLength(text: string): number {
  const protocol = /^(?:https?:\/\/)/i.exec(text)?.[0]
  if (protocol) return protocol.length
  return Array.from(text.slice(0, 2))[0]?.length ?? 0
}

function BreakableExternalLinkText(props: { text: string }) {
  return <For each={Array.from(props.text.matchAll(/\s+|\S+/g), ({ 0: word }) => word)}>{(word) => (word.length <= 16 ? word : <span class="[overflow-wrap:anywhere]">{word}</span>)}</For>
}

export function MarkdownExternalLinkContent(props: { host: string; plainText: string | null; children: JSX.Element }) {
  return (
    <Show
      when={props.plainText}
      fallback={
        <span class="[overflow-wrap:anywhere]">
          <MarkdownLinkFavicon host={props.host} />
          {props.children}
        </span>
      }
    >
      {(plainText) => (
        <>
          <span class="whitespace-nowrap">
            <MarkdownLinkFavicon host={props.host} />
            {plainText().slice(0, leadingExternalLinkTextLength(plainText()))}
          </span>
          <BreakableExternalLinkText text={plainText().slice(leadingExternalLinkTextLength(plainText()))} />
        </>
      )}
    </Show>
  )
}
