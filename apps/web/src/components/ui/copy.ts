import * as Schema from "effect/Schema"
import { createSignal, onCleanup } from "solid-js"

/** Where a copy came from, in words, so a refusal says what could not be copied (t3code's ClipboardTarget). */
export type ClipboardTarget = {
  /** An English noun for the sentence and for logs. */
  readonly target: string
  /** Shown when the clipboard API is missing (an insecure context, an old browser). */
  readonly unavailable: string
  /** Shown when the browser rejects the write. */
  readonly failure: string
}

export class ClipboardApiUnavailableError extends Schema.TaggedError<ClipboardApiUnavailableError>()("ClipboardApiUnavailableError", {
  target: Schema.String,
  displayMessage: Schema.optional(Schema.String),
}) {
  override get message(): string {
    return this.displayMessage ?? `Clipboard API is unavailable while copying ${this.target}.`
  }
}

export class ClipboardWriteError extends Schema.TaggedError<ClipboardWriteError>()("ClipboardWriteError", {
  target: Schema.String,
  displayMessage: Schema.optional(Schema.String),
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return this.displayMessage ?? `Failed to copy ${this.target} to the clipboard.`
  }
}

/** Copy text, optionally with rich flavors (t3code writeTextToClipboard, without the composer-context MIME). */
export async function writeTextToClipboard(value: string, target?: ClipboardTarget, extraFlavors?: Readonly<Record<string, string>>): Promise<void> {
  if (typeof navigator === "undefined" || !navigator.clipboard) throw new ClipboardApiUnavailableError({ target: target?.target ?? "text", displayMessage: target?.unavailable })
  const flavors = extraFlavors ? Object.entries(extraFlavors).filter(([type]) => type !== "text/plain") : []
  try {
    // Plain-text targets get the text; rich targets (mail, docs, wikis) also paste real markup.
    if (flavors.length > 0 && typeof ClipboardItem !== "undefined" && navigator.clipboard.write) {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/plain": new Blob([value], { type: "text/plain" }),
          ...Object.fromEntries(flavors.map(([type, data]) => [type, new Blob([data], { type })])),
        }),
      ])
      return
    }
    await navigator.clipboard.writeText(value)
  } catch (cause) {
    throw new ClipboardWriteError({ target: target?.target ?? "text", cause, displayMessage: target?.failure })
  }
}

/** Any binary the clipboard takes, under its own type. */
export async function writeBlobToClipboard(blob: Blob | Promise<Blob>, target?: ClipboardTarget): Promise<void> {
  if (typeof navigator === "undefined" || !navigator.clipboard?.write || typeof ClipboardItem === "undefined") {
    throw new ClipboardApiUnavailableError({ target: target?.target ?? "image", displayMessage: target?.unavailable })
  }
  try {
    const bytes = Promise.resolve(blob)
    // The clipboard can refuse before it reads the bytes; its rejection then reports the copy.
    void bytes.catch(() => undefined)
    // Safari rejects a clipboard write that starts after an await, so hand it the promise.
    const type = await bytes.then((value) => value.type || "image/png")
    await navigator.clipboard.write([new ClipboardItem({ [type]: bytes })])
  } catch (cause) {
    throw new ClipboardWriteError({ target: target?.target ?? "image", cause, displayMessage: target?.failure })
  }
}

/** Takes a factory so the write starts inside the click while the image is still being made (t3code writePngToClipboard). */
export function writePngToClipboard(png: () => Promise<Blob>, target?: ClipboardTarget): Promise<void> {
  return writeBlobToClipboard(png().then((blob) => new Blob([blob], { type: "image/png" })), target)
}

/**
 * t3code's useCopyToClipboard as a Solid helper: `copied()` is true for `timeout` ms after a write lands, a failure is
 * reported instead of swallowed, and one timer per helper keeps the copied state from outliving its component.
 */
export function createCopy(options: { timeout?: number; target?: ClipboardTarget; onError?: (error: Error) => void } = {}) {
  const { timeout = 2000, target, onError } = options
  const [copied, setCopied] = createSignal(false)
  let timer: ReturnType<typeof setTimeout> | undefined
  onCleanup(() => clearTimeout(timer))
  const settle = (write: Promise<unknown>) => {
    void write.then(
      () => {
        setCopied(true)
        clearTimeout(timer)
        if (timeout !== 0) timer = setTimeout(() => setCopied(false), timeout)
      },
      (error: unknown) => onError?.(error instanceof Error ? error : new Error(String(error))),
    )
  }
  return {
    copied,
    copy: (value: string, flavors?: Readonly<Record<string, string>>) => settle(writeTextToClipboard(value, target, flavors)),
    copyPng: (png: () => Promise<Blob>) => settle(writePngToClipboard(png, target)),
  }
}
