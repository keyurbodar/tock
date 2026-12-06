import { createMemo, createSignal, For, Show } from "solid-js"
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

/** Hosts whose favicon failed to load, shared by every link: a link to one shows the globe wherever and whenever it mounts. */
const [failedFaviconHosts, setFailedFaviconHosts] = createSignal<ReadonlySet<string>>(new Set())

function MarkdownLinkFavicon(props: { host: string }) {
  // Read per host, not once at mount: a streamed link's host changes under it ("exa" to "example.com") as its href arrives.
  const failed = () => failedFaviconHosts().has(props.host)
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
            const host = props.host
            setFailedFaviconHosts((hosts) => (hosts.has(host) ? hosts : new Set(hosts).add(host)))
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

/** Draws a piece of the link's text; `from` is the piece's offset in the whole text (the streaming reveal places it by that). */
type LinkText = (value: string, from: number) => JSX.Element
const plainLinkText: LinkText = (value) => value

function BreakableExternalLinkText(props: { text: string; from: number; draw: LinkText }) {
  const words = createMemo(() => Array.from(props.text.matchAll(/\s+|\S+/g), (match) => ({ word: match[0], from: props.from + match.index })))
  return (
    <For each={words()} keyed={false}>
      {(entry) => (
        <Show when={entry().word.length > 16} fallback={props.draw(entry().word, entry().from)}>
          <span class="[overflow-wrap:anywhere]">{props.draw(entry().word, entry().from)}</span>
        </Show>
      )}
    </For>
  )
}

export function MarkdownExternalLinkContent(props: { host: string; plainText: string | null; text?: LinkText; children: JSX.Element }) {
  const draw: LinkText = (value, from) => (props.text ?? plainLinkText)(value, from)
  return (
    <Show
      when={props.plainText !== null && props.plainText !== ""}
      fallback={
        <span class="[overflow-wrap:anywhere]">
          <MarkdownLinkFavicon host={props.host} />
          {props.children}
        </span>
      }
    >
      {(() => {
        const plainText = () => props.plainText ?? ""
        const lead = () => leadingExternalLinkTextLength(plainText())
        return (
          <>
            <span class="whitespace-nowrap">
              <MarkdownLinkFavicon host={props.host} />
              {draw(plainText().slice(0, lead()), 0)}
            </span>
            <BreakableExternalLinkText text={plainText().slice(lead())} from={lead()} draw={draw} />
          </>
        )
      })()}
    </Show>
  )
}
