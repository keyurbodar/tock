/**
 * t3code:apps/web/src/bootstrap.ts. The entry chunk stays minimal: the app streams in behind the L0 boot shell index.html
 * already painted, while the deferred icon sprite fetches once in parallel off the critical path.
 */
function loadDeferredSprite(): void {
  if (typeof document === "undefined" || document.getElementById("tock-sprite-deferred")) return
  const spriteUrl = document.querySelector<HTMLMetaElement>('meta[name="tock-sprite"]')?.content
  if (!spriteUrl) return
  void fetch(spriteUrl, { credentials: "same-origin" })
    .then((response) => (response.ok ? response.text() : ""))
    .then((svgText) => {
      if (!svgText || document.getElementById("tock-sprite-deferred")) return
      const parsed = new DOMParser().parseFromString(svgText, "image/svg+xml")
      const svg = parsed.documentElement
      if (svg && svg.tagName.toLowerCase() === "svg") {
        document.body.appendChild(document.importNode(svg, true))
      }
    })
    .catch(() => undefined)
}

export const boot = import("./main")
loadDeferredSprite()
