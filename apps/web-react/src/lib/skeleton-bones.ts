/**
 * The loading skeleton's measuring rules, from the design (Yuki-skeleton: "bars measured from the real screen, surfaces
 * keep"). Every line of text becomes a bar 55% of its font size tall, every icon a square at 86% of its box, avatars
 * (`data-sk="av"`) circles, images (`img`, `data-sk`) their own box and radius, and an empty field a 96 × 8 bar. Surfaces
 * are not bones: they keep their real colour underneath. Bones are clipped to every scrolling or clipping ancestor.
 */

/** A part of a component that is not content (hover-only actions): left out of its skeleton. */
export const SKELETON_IGNORE = "data-skeleton-ignore"
/** Decorative art that stays as it is while loading (the mascot): not a bone, and index.html paints the image itself. */
export const SKELETON_KEEP = "data-skeleton-keep"

export type BoneRadius = "text" | "icon" | "round" | string

/** A bone in px relative to the measured base; `radius` is a role (text, icon, round) or the element's own radius. */
export interface Bone {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
  readonly radius: BoneRadius
}

interface Box {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

const EVERYWHERE: Box = { left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity }

const intersect = (a: Box, b: Box): Box => ({
  left: Math.max(a.left, b.left),
  top: Math.max(a.top, b.top),
  right: Math.min(a.right, b.right),
  bottom: Math.min(a.bottom, b.bottom),
})

export function measureBones(root: Element, base: { readonly left: number; readonly top: number }, viewport: Box = EVERYWHERE): Bone[] {
  const bones: Bone[] = []
  const clips = new Map<Element, Box>()
  // The visible part of an element's content: inside every ancestor that clips (overflow, ellipsis), up to the root.
  const clipOf = (element: Element | null): Box => {
    if (!element || element === root.parentElement) return viewport
    const known = clips.get(element)
    if (known) return known
    const outer = clipOf(element.parentElement)
    const style = getComputedStyle(element)
    let box = outer
    if (style.overflowX !== "visible" || style.overflowY !== "visible" || style.textOverflow === "ellipsis") {
      const rect = element.getBoundingClientRect()
      box = intersect(outer, { left: rect.left, top: rect.top, right: rect.right - (parseFloat(style.paddingRight) || 0), bottom: rect.bottom })
    }
    clips.set(element, box)
    return box
  }
  const push = (rect: Box, radius: BoneRadius, within: Box) => {
    const box = intersect(rect, within)
    if (box.right - box.left < 2 || box.bottom - box.top < 2) return
    bones.push({ x: box.left - base.left, y: box.top - base.top, w: box.right - box.left, h: box.bottom - box.top, radius })
  }
  const hidden = (element: Element) =>
    element.closest(`[${SKELETON_IGNORE}], [${SKELETON_KEEP}], [data-sk]`) !== null ||
    (typeof element.checkVisibility === "function" && !element.checkVisibility({ opacityProperty: true, visibilityProperty: true }))

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  while (walker.nextNode()) {
    const text = walker.currentNode
    const element = text.parentElement
    if (!element || !text.textContent?.trim() || element.closest("svg") || hidden(element)) continue
    const size = parseFloat(getComputedStyle(element).fontSize) || 14
    const height = Math.round(size * 0.55)
    const within = clipOf(element)
    range.selectNodeContents(text)
    for (const line of range.getClientRects()) {
      const top = line.top + (line.height - height) / 2 + size * 0.06
      push({ left: line.left, top, right: line.right, bottom: top + height }, "text", within)
    }
  }
  for (const icon of root.querySelectorAll("svg")) {
    if (icon.parentElement?.closest("svg") || hidden(icon)) continue
    const rect = icon.getBoundingClientRect()
    const side = Math.min(rect.width, rect.height) * 0.86
    const left = rect.left + (rect.width - side) / 2
    const top = rect.top + (rect.height - side) / 2
    push({ left, top, right: left + side, bottom: top + side }, "icon", clipOf(icon.parentElement))
  }
  for (const media of root.querySelectorAll("img, video, canvas, [data-sk]")) {
    if (media.parentElement?.closest(`[data-sk], [${SKELETON_IGNORE}], [${SKELETON_KEEP}]`) || media.closest(`[${SKELETON_KEEP}]`)) continue
    if (typeof media.checkVisibility === "function" && !media.checkVisibility({ visibilityProperty: true })) continue
    const rect = media.getBoundingClientRect()
    const round = media.getAttribute("data-sk") === "av"
    push(rect, round ? "round" : getComputedStyle(media).borderRadius, clipOf(media.parentElement))
  }
  // An empty field shows a short bar where its placeholder starts.
  for (const field of root.querySelectorAll("input:not([type=checkbox]):not([type=radio]):not([type=hidden]), textarea, p.is-editor-empty[data-placeholder]")) {
    if (hidden(field)) continue
    if ((field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) && field.value) continue
    const rect = field.getBoundingClientRect()
    const style = getComputedStyle(field)
    const left = rect.left + (parseFloat(style.paddingLeft) || 0)
    const top = rect.top + rect.height / 2 - 4
    push({ left, top, right: left + 96, bottom: top + 8 }, "text", clipOf(field.parentElement))
  }
  return bones
}
