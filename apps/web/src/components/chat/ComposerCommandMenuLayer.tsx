import { Portal, type JSX } from "@solidjs/web"
import { createEffect, createSignal, Show } from "solid-js"

/**
 * Ported from t3code:apps/web/src/components/chat/ComposerCommandMenuLayer.tsx: mounts the command menu over the
 * composer, full width between its drawer insets, and slides it down over the composer when there is too little room
 * above. Positions from the composer's DOM rect, tracking window resize, scroll and ancestor resizes.
 */
type Position = { bottom: number; left: number; maxHeight: number; width: number }

const same = (a: Position, b: Position) => a.bottom === b.bottom && a.left === b.left && a.maxHeight === b.maxHeight && a.width === b.width

export function ComposerCommandMenuLayer(props: { anchor: HTMLElement | null; canOverflowTop?: boolean; children: JSX.Element }) {
  const [position, setPosition] = createSignal<Position | null>(null)
  let stop = () => {}

  createEffect(
    () => [props.anchor, props.canOverflowTop ?? false] as const,
    ([anchor, canOverflowTop]) => {
      if (!anchor) return
      const update = () => {
        const form = anchor.closest<HTMLElement>('[data-chat-composer-form="true"]')
        const mainSurface = form?.querySelector<HTMLElement>('[data-chat-composer-main-surface="true"]')
        const rect = (mainSurface ?? form ?? anchor).getBoundingClientRect()
        const rootFontSizePx = Number.parseFloat(window.getComputedStyle(document.documentElement).fontSize) || 16
        const drawerInsetRem = Number.parseFloat(window.getComputedStyle(form ?? anchor).getPropertyValue("--chat-composer-drawer-inset"))
        const drawerInset = drawerInsetRem * rootFontSizePx
        const width = rect.width - drawerInset * 2
        if (width <= 0) {
          setPosition(null)
          return
        }
        const composerOverlap = rootFontSizePx + 1
        const spaceAbove = rect.top + composerOverlap
        const bottom = window.innerHeight - spaceAbove
        const floorHeight = Math.max(96, spaceAbove - 24)
        const maxHeight = canOverflowTop ? floorHeight : Math.min(floorHeight, window.innerHeight)
        const next: Position = {
          // With too little room above, the menu slides down over the composer instead of past the window top.
          bottom: canOverflowTop ? bottom : Math.min(bottom, window.innerHeight - maxHeight),
          left: rect.left + drawerInset,
          maxHeight,
          width,
        }
        setPosition((current) => (current && same(current, next) ? current : next))
      }

      update()
      window.addEventListener("resize", update)
      window.addEventListener("scroll", update, true)
      const observed: Element[] = [anchor]
      for (let element = anchor.parentElement; element; element = element.parentElement) observed.push(element)
      const resize = new ResizeObserver(update)
      for (const element of observed) resize.observe(element)
      stop = () => {
        resize.disconnect()
        window.removeEventListener("resize", update)
        window.removeEventListener("scroll", update, true)
      }
      return () => stop()
    },
  )

  return (
    <Show when={props.anchor && position()}>
      {(current) => (
        <Portal>
          <div
            class="pointer-events-auto fixed z-40 flex flex-col"
            data-composer-drawer-layer="true"
            style={{ bottom: `${current().bottom}px`, left: `${current().left}px`, "max-height": `${current().maxHeight}px`, width: `${current().width}px` }}
          >
            {props.children}
          </div>
        </Portal>
      )}
    </Show>
  )
}
