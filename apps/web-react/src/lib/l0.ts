declare global {
  interface Window {
    /** index.html's L0 paint of the hot snapshot, on screen until the app shell or onboarding replaces it. */
    __kikoL0?: HTMLElement
  }
}

/** Removes the L0 paint once real UI is on screen (B4). */
export function retireL0Paint(): void {
  window.__kikoL0?.remove()
  window.__kikoL0 = undefined
}
