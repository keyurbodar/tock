// Ported from t3code:apps/web/src/lib/imageCompression.ts (declarations Tock reaches; bodies verbatim).
import { type EncodeCanvas, encodeCanvasOnThisThread } from "./imageCanvas";
import type { ImageWorkerResponse, ImageWorkerResults, ImageWorkerTask } from "./imageCompression.worker";

let imageWorker: Worker | null = null;
let imageWorkerUnavailable = false;
let nextImageWorkerId = 0;
const pendingImageWorkerTasks = new Map<number, (response: ImageWorkerResponse | null) => void>();

function settleImageWorkerTask(id: number, response: ImageWorkerResponse | null) {
  pendingImageWorkerTasks.get(id)?.(response);
  pendingImageWorkerTasks.delete(id);
}

function startImageWorker(): Worker | null {
  if (imageWorker || imageWorkerUnavailable || typeof Worker !== "function") return imageWorker;
  try {
    imageWorker = new Worker(new URL("./imageCompression.worker.ts", import.meta.url), {
      type: "module",
    });
  } catch {
    imageWorkerUnavailable = true;
    return null;
  }
  imageWorker.addEventListener("message", (event: MessageEvent<ImageWorkerResponse>) =>
    settleImageWorkerTask(event.data.id, event.data),
  );
  imageWorker.addEventListener("error", () => {
    imageWorkerUnavailable = true;
    imageWorker?.terminate();
    imageWorker = null;
    for (const id of pendingImageWorkerTasks.keys()) settleImageWorkerTask(id, null);
  });
  return imageWorker;
}

/**
 * Chromium runs main-thread canvas encodes as idle tasks (~1 s each on a page with no idle time),
 * and main-thread Blob reads wait behind every busy frame. A worker does neither.
 * `null` means the caller should do the work on the main thread.
 */
async function runInImageWorker<Task extends ImageWorkerTask>(
  task: Task,
  transfer: Transferable[] = [],
): Promise<{ value: ImageWorkerResults[Task["kind"]] } | null> {
  const worker = startImageWorker();
  if (!worker) return null;
  const id = nextImageWorkerId++;
  const response = await new Promise<ImageWorkerResponse | null>((resolve) => {
    pendingImageWorkerTasks.set(id, resolve);
    worker.postMessage({ id, task }, transfer);
  });
  return response && "value" in response
    ? { value: response.value as ImageWorkerResults[Task["kind"]] }
    : null;
}

export const encodeCanvas: EncodeCanvas = async (canvas, colorSpace, quality, mimeType) => {
  if (
    typeof OffscreenCanvas === "function" &&
    canvas instanceof OffscreenCanvas &&
    startImageWorker()
  ) {
    const bitmap = await createImageBitmap(canvas);
    // The worker may have failed during the snapshot; then this falls back below.
    const encoded = await runInImageWorker(
      { kind: "encode", bitmap, colorSpace, mimeType, quality },
      [bitmap],
    );
    if (encoded) return encoded.value;
    bitmap.close();
  }
  return encodeCanvasOnThisThread(canvas, colorSpace, quality, mimeType);
};

const HEIC_IMAGE_MIME_TYPE = /^image\/hei(?:c|f)$/i
const HEIC_IMAGE_EXTENSION = /\.(?:heic|heif)$/i

/** Ported from t3code:apps/web/src/lib/imageCompression.ts (isHeicImageFile); Tock's composer intake reaches it. */
export function isHeicImageFile(file: Pick<File, "name" | "type">): boolean {
  if (HEIC_IMAGE_MIME_TYPE.test(file.type)) {
    return true
  }
  return (
    (file.type === "" || file.type.toLowerCase() === "application/octet-stream") &&
    HEIC_IMAGE_EXTENSION.test(file.name)
  )
}
