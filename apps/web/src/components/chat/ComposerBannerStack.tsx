import type { JSX } from "@solidjs/web"
import { createSignal, For, onCleanup, onSettled, Show } from "solid-js"
import { Button } from "~/components/ui/button"
import { Icon } from "~/components/ui/icon"
import { HoverCard, HoverCardContent, HoverCardTrigger } from "~/components/ui/popover"
import {
  COMPOSER_BANNER_FADE_IN,
  ComposerBannerActions,
  ComposerBannerAttachment,
  ComposerBannerChildren,
  ComposerBannerContent,
  ComposerBannerDismiss,
  ComposerBannerIcon,
  ComposerBannerRoot,
  ComposerBannerRow,
  type ComposerBannerVariant,
} from "./composer-banner"

/**
 * Ported from t3code:apps/web/src/components/chat/ComposerBannerStack.tsx: the notices about sending from this
 * composer, each its own attached card. Consecutive cards join edge to edge, and the last joins the composer below it.
 * Detached cards stand apart instead, for layouts where the composer must not move when a notice appears.
 */
export type ComposerBannerGroup = "environment" | "attention"

export interface ComposerBannerStackItem {
  readonly id: string
  readonly variant: ComposerBannerVariant
  readonly group?: ComposerBannerGroup
  readonly icon: JSX.Element
  readonly title: JSX.Element
  readonly description?: JSX.Element
  readonly children?: JSX.Element
  readonly actions?: JSX.Element
  readonly dismissLabel?: string
  readonly onDismiss?: () => void
}

/**
 * Where a notice sits in the stack. The machine comes first, then what needs you; the order is fixed so rows never
 * trade places as notices come and go (t3code:ComposerBannerStack.tsx:10-14).
 */
const GROUPS = ["environment", "attention"] as const

export function ComposerBannerStack(props: { items: ReadonlyArray<ComposerBannerStackItem>; detached?: boolean }) {
  const ordered = () => GROUPS.flatMap((group) => props.items.filter((item) => (item.group ?? "attention") === group))
  return (
    <For each={ordered()}>
      {(item) =>
        props.detached ? (
          <div data-composer-banner-stack="true" class={COMPOSER_BANNER_FADE_IN}>
            <NoticeCard item={item} detached />
          </div>
        ) : (
          <ComposerBannerAttachment data-composer-banner-stack="true" class={COMPOSER_BANNER_FADE_IN}>
            <NoticeCard item={item} />
          </ComposerBannerAttachment>
        )
      }
    </For>
  )
}

const SUBPIXEL_ROUNDING = 0.001

/**
 * t3code:ComposerBannerStack.tsx:65-166 (NoticeText): a truncated title grows a details button whose popover shows
 * the whole text. The two rects can disagree by float rounding, so real overflow is at least one layout unit.
 */
export function NoticeText(props: { children: JSX.Element; class: string; detailsLabel: string }) {
  const [detailsAtWidth, setDetailsAtWidth] = createSignal<number | null>(null)
  let textEl!: HTMLSpanElement
  let detailsEl: HTMLButtonElement | undefined

  let stop = () => {}
  onSettled(() => {
    const text = textEl
    const banner = text.closest<HTMLElement>("[data-slot=composer-banner]")
    const range = document.createRange()
    const measure = () => {
      // Ignore the space taken by the details button itself so it cannot
      // sustain its own overflow after the text would otherwise fit.
      const recoveredWidth = detailsEl ? detailsEl.offsetWidth + 4 : 0
      const hidden = getComputedStyle(text).position === "absolute"
      const overflowing =
        hidden ||
        [text, ...text.querySelectorAll("*")].some((element) => {
          // A range spans laid-out content only; scrollWidth also counts positioned layers
          // such as a link's touch hit area, which overflow without cutting any text.
          range.selectNodeContents(element)
          return range.getBoundingClientRect().width > element.getBoundingClientRect().width + recoveredWidth + SUBPIXEL_ROUNDING
        })
      // The button's width can wrap the banner's actions onto a second row, which gives
      // the text room and removes the button, which unwraps the row again. Once shown,
      // the button stays until the banner itself gets wider than where it appeared.
      const width = banner?.clientWidth ?? text.clientWidth
      setDetailsAtWidth((shownAt) => (overflowing ? (shownAt ?? width) : banner && shownAt !== null && width <= shownAt ? shownAt : null))
    }
    measure()
    const resize = new ResizeObserver(measure)
    resize.observe(text)
    if (banner) resize.observe(banner)
    let content = text.textContent
    const mutations = new MutationObserver(() => {
      if (text.textContent !== content) {
        content = text.textContent
        setDetailsAtWidth(null)
      }
      measure()
    })
    mutations.observe(text, { childList: true, subtree: true, characterData: true })
    stop = () => {
      resize.disconnect()
      mutations.disconnect()
    }
  })
  onCleanup(() => stop())

  return (
    <span class="contents">
      <span ref={textEl} class={props.class}>
        {props.children}
      </span>
      <Show when={detailsAtWidth() !== null}>
        <HoverCard>
          <HoverCardTrigger
            render={(trigger) => (
              <Button {...trigger} ref={(el) => void (detailsEl = el)} size="icon-xs" variant="ghost-muted" aria-label={props.detailsLabel} class="flex-none self-center">
                <Icon name="info" />
              </Button>
            )}
          />
          <HoverCardContent class="max-w-[min(30rem,calc(100vw-2rem))] whitespace-normal wrap-anywhere p-2 text-xs">
            <div class="max-h-[min(24rem,40dvh)] overflow-y-auto">{props.children}</div>
          </HoverCardContent>
        </HoverCard>
      </Show>
    </span>
  )
}

/** t3code:ComposerBannerStack.tsx:168-227 (NoticeCard). */
function NoticeCard(props: { item: ComposerBannerStackItem; detached?: boolean }) {
  return (
    <ComposerBannerRoot
      role={props.item.variant === "error" || props.item.variant === "warning" ? "alert" : undefined}
      variant={props.item.variant}
      detached={props.detached}
      density="comfortable"
      data-chat-composer-collapsed-controls="true"
    >
      <ComposerBannerRow layout="wrap-actions">
        <ComposerBannerIcon class="h-(--composer-banner-icon-column) self-start">{props.item.icon}</ComposerBannerIcon>
        <ComposerBannerContent class="items-baseline whitespace-nowrap">
          <NoticeText detailsLabel={typeof props.item.title === "string" ? `Show full title: ${props.item.title}` : "Show title details"} class="min-w-0 truncate font-medium leading-7 sm:leading-6">
            {props.item.title}
          </NoticeText>
          {props.item.description ? (
            <NoticeText
              detailsLabel={typeof props.item.title === "string" ? `Show details: ${props.item.title}` : "Show notice details"}
              class="w-0 min-w-0 grow truncate text-muted-foreground @max-[400px]:sr-only"
            >
              {props.item.description}
            </NoticeText>
          ) : null}
        </ComposerBannerContent>
        {props.item.actions || props.item.onDismiss ? (
          <ComposerBannerActions class="min-w-14 sm:min-w-12">
            {props.item.actions}
            {props.item.onDismiss ? <ComposerBannerDismiss label={props.item.dismissLabel ?? "Dismiss warning"} onClick={props.item.onDismiss} /> : null}
          </ComposerBannerActions>
        ) : null}
      </ComposerBannerRow>
      {props.item.children ? <ComposerBannerChildren>{props.item.children}</ComposerBannerChildren> : null}
    </ComposerBannerRoot>
  )
}
