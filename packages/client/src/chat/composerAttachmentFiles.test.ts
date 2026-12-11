// Ported from t3code:apps/web/src/components/chat/composerAttachmentFiles.test.ts. The cases for the upload-capability
// budget and the draft's upload release are left out with the functions they cover (see the module's header).
import { afterEach, describe, expect, it, vi } from "vitest"

import {
  classifyComposerAttachmentFile,
  clipboardHtmlImageContent,
  composerFileAttachmentMimeType,
  composerImageDedupKey,
  imagesToAttachBesidePastedText,
  normalizeComposerImageFileMimeType,
  readComposerImageBytes,
  shouldHandleComposerAttachmentPaste,
} from "./composerAttachmentFiles"

describe("composer attachment files", () => {
  it("keeps previewable images providers cannot accept on the file path", () => {
    expect(classifyComposerAttachmentFile({ name: "diagram.svg", type: "image/svg+xml" })).toBe("file")
    expect(classifyComposerAttachmentFile({ name: "diagram.SVG", type: "" })).toBe("file")
    expect(classifyComposerAttachmentFile({ name: "diagram.svg", type: "application/octet-stream" })).toBe("file")
    expect(classifyComposerAttachmentFile({ name: "photo.tiff", type: "image/tiff" })).toBe("file")
    expect(classifyComposerAttachmentFile({ name: "report.pdf", type: "application/pdf" })).toBe("file")
    expect(classifyComposerAttachmentFile({ name: "picture.bmp", type: "image/bmp" })).toBe("file")
    expect(classifyComposerAttachmentFile({ name: "layers.psd", type: "image/vnd.adobe.photoshop" })).toBe("unsupported-image")
  })

  it("keeps DNG originals on the file path without changing their bytes", async () => {
    const bytes = new Uint8Array([0x49, 0x49, 0x2a, 0x00, 0x08, 0, 0, 0, 0xfe, 0xff, 0x00, 0x80])
    const files = [
      new File([bytes], "photo.DNG", { type: "image/tiff" }),
      new File([bytes], "photo.dng", { type: "image/png" }),
      new File([bytes], "photo.dng", { type: "image/jpeg" }),
      new File([bytes], "clipboard", { type: "image/dng" }),
      new File([bytes], "clipboard", { type: "image/x-dng" }),
      new File([bytes], "clipboard", { type: "image/x-adobe-dng" }),
    ]

    const attachments = await Promise.all(
      files.map(async (file) => ({
        kind: classifyComposerAttachmentFile(file),
        bytes: new Uint8Array(await normalizeComposerImageFileMimeType(file).arrayBuffer()),
      })),
    )

    expect(attachments).toEqual(files.map(() => ({ kind: "file", bytes })))
  })

  it("keeps a DNG's misleading MIME label out of downstream image detection", () => {
    for (const type of ["image/png", "image/jpeg", "image/tiff", "image/dng", ""]) {
      expect(composerFileAttachmentMimeType({ name: "photo.DNG", type })).toBe("image/x-adobe-dng")
    }
  })

  it("claims a captioned DNG paste even when its MIME is generic", () => {
    const file = new File(["raw"], "photo.dng", { type: "application/octet-stream" })

    expect(shouldHandleComposerAttachmentPaste({ files: [file], plainText: "Inspect this original" })).toBe(true)
  })

  it("keeps ordinary images on their existing paths", () => {
    const files = [
      { name: "photo.jpg", type: "image/jpeg" },
      { name: "export.dng.png", type: "image/png" },
      { name: "photo.webp", type: "image/webp" },
      { name: "photo.gif", type: "image/gif" },
      { name: "photo.heic", type: "" },
      { name: "scan.tif", type: "image/tiff" },
      { name: "photo.cr2", type: "image/x-canon-cr2" },
    ]

    expect(files.map(classifyComposerAttachmentFile)).toEqual([
      "image",
      "image",
      "image",
      "image",
      "image",
      "file",
      "unsupported-image",
    ])
  })

  it("preserves text paste when an application adds a synthetic generic file", () => {
    const file = new File(["clipboard"], "clipboard.rtf", { type: "application/rtf" })

    expect(shouldHandleComposerAttachmentPaste({ files: [file], plainText: "Copied text" })).toBe(false)
  })

  it("claims SVG pastes even when text is present", () => {
    const image = new File(["svg"], "diagram.svg", { type: "image/svg+xml" })
    expect(shouldHandleComposerAttachmentPaste({ files: [image], plainText: "Image caption" })).toBe(true)
  })

  it("leaves a Word image-and-text clipboard to the text path, with or without Paste as Text", () => {
    const image = new File(["png"], "image.png", { type: "image/png" })
    const input = { files: [image], plainText: "Hello from Word", bypassAutoAttachment: true }
    expect(shouldHandleComposerAttachmentPaste(input)).toBe(false)
    // A plain paste of the same Word clipboard keeps the text too.
    expect(shouldHandleComposerAttachmentPaste({ ...input, bypassAutoAttachment: false })).toBe(false)
    // Firefox's Copy Image adds the image URL as text and only an <img> as HTML; the image attaches.
    expect(shouldHandleComposerAttachmentPaste({ files: [image], plainText: "https://example.com/image.png", htmlIsOnlyImage: true })).toBe(true)
    // Finder adds a copied file's name as text.
    expect(shouldHandleComposerAttachmentPaste({ files: [image], plainText: "image.png" })).toBe(true)
    // A QQ or WeChat message has its text beside an <img> in the HTML: the image attaches too.
    const message = { files: [image], plainText: "Look at this", htmlHasImageAndText: true }
    expect(shouldHandleComposerAttachmentPaste(message)).toBe(false)
    expect(imagesToAttachBesidePastedText(message)).toEqual([image])
    expect(imagesToAttachBesidePastedText({ ...message, htmlHasImageAndText: false })).toEqual([])
    expect(imagesToAttachBesidePastedText({ ...message, bypassAutoAttachment: true })).toEqual([])
  })

  it("preserves text when the clipboard also includes generic image files", () => {
    const image = new File(["tiff"], "photo.tiff", { type: "image/tiff" })
    expect(shouldHandleComposerAttachmentPaste({ files: [image], plainText: "Image caption" })).toBe(false)
  })
})

describe("composer image MIME types", () => {
  it("labels an image handed over with an empty or generic type by its extension, keeping its bytes", async () => {
    const original = new File(["png"], "Screenshot.PNG", { type: "", lastModified: 1234 })

    const normalized = normalizeComposerImageFileMimeType(original)

    expect([normalized.type, normalized.name, normalized.lastModified]).toEqual(["image/png", "Screenshot.PNG", 1234])
    expect(await normalized.text()).toBe("png")
    expect(normalizeComposerImageFileMimeType(new File(["x"], "photo.jpg", { type: "application/octet-stream" })).type).toBe("image/jpeg")
    expect(classifyComposerAttachmentFile({ name: "photo.webp", type: "application/octet-stream" })).toBe("image")
  })

  it("keeps a definite type, an unknown extension and a dotfile as they are", () => {
    const files = [
      new File(["x"], "photo.png", { type: "text/plain" }),
      new File(["x"], "notes.txt", { type: "" }),
      new File(["x"], ".png", { type: "" }),
    ]

    for (const file of files) expect(normalizeComposerImageFileMimeType(file)).toBe(file)
    expect(classifyComposerAttachmentFile({ name: "notes.txt", type: "" })).toBe("file")
  })
})

describe("composerImageDedupKey", () => {
  const image = (file: File) => ({ mimeType: file.type, sizeBytes: file.size, name: file.name, file })
  const png = (bytes: number[], name = "shot.png", type = "image/png") => new File([new Uint8Array(bytes)], name, { type })

  it("matches a byte-for-byte repeat of an image even when it was saved again later", async () => {
    const first = png([1, 2, 3, 4])
    const again = new File([new Uint8Array([1, 2, 3, 4])], "shot.png", { type: "image/png", lastModified: first.lastModified + 60_000 })
    await readComposerImageBytes(first)
    await readComposerImageBytes(again)

    expect(composerImageDedupKey(image(again))).toBe(composerImageDedupKey(image(first)))
  })

  it("tells apart images that differ in bytes, name or type", async () => {
    const base = png([1, 2, 3, 4])
    const others = [png([1, 2, 3, 5]), png([1, 2, 3, 4], "other.png"), png([1, 2, 3, 4], "shot.png", "image/jpeg")]
    for (const file of [base, ...others]) await readComposerImageBytes(file)

    for (const other of others) expect(composerImageDedupKey(image(other))).not.toBe(composerImageDedupKey(image(base)))
  })

  it("matches an image whose bytes were never read only with itself", () => {
    const first = png([9, 9])
    const second = png([9, 9])

    expect(composerImageDedupKey(image(first))).toBe(composerImageDedupKey(image(first)))
    expect(composerImageDedupKey(image(second))).not.toBe(composerImageDedupKey(image(first)))
  })
})

describe("clipboardHtmlImageContent", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  /** Node has no DOMParser; this stands in for the browser's with what the classifier reads. */
  function useBrowserHtmlParser() {
    vi.stubGlobal(
      "DOMParser",
      class {
        parseFromString(html: string) {
          return {
            body: {
              querySelector: (selector: string) => (selector === "img" && /<img\b/i.test(html) ? {} : null),
              textContent: html.replace(/<[^>]*>/g, ""),
            },
          }
        }
      },
    )
  }

  it("tells Copy Image, a chat message and rich text apart", () => {
    useBrowserHtmlParser()

    expect(clipboardHtmlImageContent('<meta charset="utf-8"><img src="https://example.com/a.png">')).toBe("only-image")
    expect(clipboardHtmlImageContent('<div>Look at this <img src="blob:qq/1"></div>')).toBe("image-and-text")
    expect(clipboardHtmlImageContent("<p>Hello from Word</p>")).toBe("none")
    expect(clipboardHtmlImageContent("")).toBe("none")
  })
})

describe("pasted files beside text", () => {
  it("attaches only the images of a message copied with its text", () => {
    const image = new File(["png"], "image.png", { type: "image/png" })
    const document = new File(["pdf"], "report.pdf", { type: "application/pdf" })

    expect(
      imagesToAttachBesidePastedText({ files: [image, document], plainText: "Look at this", htmlHasImageAndText: true }),
    ).toEqual([image])
  })

  it("keeps a Finder copy of a non-image file on the text path", () => {
    const document = new File(["pdf"], "report.pdf", { type: "application/pdf" })

    expect(shouldHandleComposerAttachmentPaste({ files: [document], plainText: "report.pdf" })).toBe(false)
  })
})
