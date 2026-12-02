import { createSignal, onCleanup } from "solid-js"

/**
 * Whether any element matching the selector is an open layer: shown and not inert. Layers like the palette stay mounted
 * while closed (an inert, invisible sheet), so asking only whether one exists in the DOM is always yes.
 */
export const layerOpen = (selector: string): boolean =>
  [...document.querySelectorAll(selector)].some(
    (el) => !el.closest("[inert]") && el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && el.getBoundingClientRect().width > 0,
  )

const [open, setOpen] = createSignal<ReadonlyMap<symbol, (() => void) | undefined>>(new Map())

/**
 * Whether a menu, dialog or popover is open, as each one reports its own open state: the context t3code's keybinding
 * when-clauses read (t3code:apps/web/src/keybindings.ts ShortcutMatchContext), so a key asks state, not the DOM.
 */
export const layersOpen = () => open().size > 0

/** Closes every open layer that can close itself (menus, popovers), before a new top-level surface such as the palette opens. */
export const closeLayers = () => open().forEach((close) => close?.())

/** A floating surface reports whether it is open, and how to close it; it stops counting once it unmounts. */
export function trackLayer(close?: () => void): (isOpen: boolean) => void {
  const id = Symbol()
  const report = (isOpen: boolean) =>
    setOpen((all) => {
      if (all.has(id) === isOpen) return all
      const next = new Map(all)
      if (isOpen) next.set(id, close)
      else next.delete(id)
      return next
    })
  onCleanup(() => report(false))
  return report
}
