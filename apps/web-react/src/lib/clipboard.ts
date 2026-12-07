export interface ClipboardTarget {
  readonly target: string
  readonly unavailable: string
  readonly failure: string
}

/** Copies text to the clipboard, falling back to a temporary textarea when navigator.clipboard is unavailable. */
export async function writeTextToClipboard(value: string, target?: ClipboardTarget): Promise<void> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value)
      return
    } catch {
      // Fall through to execCommand fallback
    }
  }
  if (typeof document !== "undefined") {
    const textarea = document.createElement("textarea")
    textarea.value = value
    textarea.setAttribute("readonly", "")
    textarea.style.position = "fixed"
    textarea.style.opacity = "0"
    textarea.style.pointerEvents = "none"
    document.body.appendChild(textarea)
    textarea.select()
    let ok = false
    try {
      ok = document.execCommand("copy")
    } catch {
      ok = false
    }
    document.body.removeChild(textarea)
    if (ok) return
  }
  throw new Error(target?.unavailable ?? "Clipboard API is unavailable.")
}

/** Writes a binary blob (such as an image) to the clipboard under its MIME type. */
export async function writeBlobToClipboard(
  blob: Blob | Promise<Blob>,
  target?: ClipboardTarget,
): Promise<void> {
  if (
    typeof navigator === "undefined" ||
    !navigator.clipboard?.write ||
    typeof ClipboardItem === "undefined"
  ) {
    throw new Error(target?.unavailable ?? "Clipboard API is unavailable.")
  }
  try {
    const bytes = Promise.resolve(blob)
    void bytes.catch(() => undefined)
    const resolved = await bytes
    const type = resolved.type || "image/png"
    await navigator.clipboard.write([new ClipboardItem({ [type]: resolved })])
  } catch (cause) {
    throw new Error(target?.failure ?? `Failed to copy ${target?.target ?? "image"}.`, { cause })
  }
}
