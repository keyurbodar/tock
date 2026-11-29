/**
 * Whether any element matching the selector is an open layer: shown and not inert. Layers like the palette stay mounted
 * while closed (an inert, invisible sheet), so asking only whether one exists in the DOM is always yes.
 */
export const layerOpen = (selector: string): boolean =>
  [...document.querySelectorAll(selector)].some(
    (el) => !el.closest("[inert]") && el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && el.getBoundingClientRect().width > 0,
  )
