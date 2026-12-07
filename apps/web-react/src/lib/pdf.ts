import type { PDFDocumentProxy } from "pdfjs-dist"
import { lazyModule } from "./lazy"

/** pdf.js and its worker load only when a PDF is on screen. */
const pdfjs = lazyModule(() =>
  Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]).then(
    ([pdf, worker]) => {
      pdf.GlobalWorkerOptions.workerSrc = worker.default
      return pdf
    },
  ),
)

export const openPdf = async (url: string): Promise<PDFDocumentProxy> =>
  (await pdfjs()).getDocument({ url }).promise

/** Draws one page at a CSS width, sharp on retina. */
export async function renderPage(
  doc: PDFDocumentProxy,
  number: number,
  width: number,
): Promise<HTMLCanvasElement> {
  const page = await doc.getPage(number)
  const scale = (width * (window.devicePixelRatio || 1)) / page.getViewport({ scale: 1 }).width
  const viewport = page.getViewport({ scale })
  const canvas = document.createElement("canvas")
  canvas.width = Math.round(viewport.width)
  canvas.height = Math.round(viewport.height)
  canvas.style.width = `${width}px`
  await page.render({ canvas, viewport }).promise
  return canvas
}
