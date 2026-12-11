import { afterEach, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { vi } from "vitest";

import { decodeImagePreview, ImagePreviewError } from "./decodeImagePreview";

type Reply = { readonly blob: Blob } | { readonly message: string } | "crash" | "silence";

/** Stands in for imageDecode.worker.ts: answers each request with `reply`. */
function installDecoderWorker(reply: Reply) {
  const workers: { request?: { bytes: ArrayBuffer; heif: boolean }; terminated: boolean }[] = [];
  vi.stubGlobal(
    "Worker",
    class extends EventTarget {
      readonly record: (typeof workers)[number] = { terminated: false };
      constructor() {
        super();
        workers.push(this.record);
      }
      postMessage(request: { bytes: ArrayBuffer; heif: boolean }) {
        this.record.request = request;
        queueMicrotask(() => {
          if (reply === "silence") return;
          if (reply === "crash") this.dispatchEvent(new Event("error"));
          else this.dispatchEvent(new MessageEvent("message", { data: reply }));
        });
      }
      terminate() {
        this.record.terminated = true;
      }
    },
  );
  return workers;
}

function serve(response: () => Response) {
  const requests: { url: string; signal: AbortSignal }[] = [];
  vi.stubGlobal("fetch", async (url: string, init: { signal: AbortSignal }) => {
    requests.push({ url, signal: init.signal });
    return response();
  });
  return requests;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("decodeImagePreview", () => {
  it.effect("downloads the image, hands its bytes to the decoder and returns its PNG, then stops both", () =>
    Effect.gen(function* () {
      const png = new Blob(["png"], { type: "image/png" });
      const workers = installDecoderWorker({ blob: png });
      const requests = serve(() => new Response(new Uint8Array([1, 2, 3])));

      const blob = yield* decodeImagePreview("https://files.example.com/scan.tiff", false);

      expect(blob).toBe(png);
      expect(requests.map((request) => request.url)).toEqual(["https://files.example.com/scan.tiff"]);
      expect([...new Uint8Array(workers[0]!.request!.bytes)]).toEqual([1, 2, 3]);
      expect(workers[0]!.request!.heif).toBe(false);
      expect(workers[0]!.terminated).toBe(true);
      expect(requests[0]!.signal.aborted).toBe(true);
    }),
  );

  it.effect("fails with the decoder's own reason when it cannot decode the image", () =>
    Effect.gen(function* () {
      installDecoderWorker({ message: "This TIFF file is damaged." });
      serve(() => new Response(new Uint8Array([1, 2, 3])));

      const error = yield* Effect.flip(decodeImagePreview("/scan.tiff", false));

      expect(error).toBeInstanceOf(ImagePreviewError);
      expect(error.message).toBe("This TIFF file is damaged.");
    }),
  );

  it.effect("fails when the decoder cannot load", () =>
    Effect.gen(function* () {
      installDecoderWorker("crash");
      serve(() => new Response(new Uint8Array([1, 2, 3])));

      const error = yield* Effect.flip(decodeImagePreview("/photo.heic", true));

      expect(error.message).toBe("Could not load the image decoder.");
    }),
  );

  it.effect("fails when the file cannot be downloaded or is too large to preview", () =>
    Effect.gen(function* () {
      installDecoderWorker("silence");
      serve(() => new Response("missing", { status: 404 }));
      const missing = yield* Effect.flip(decodeImagePreview("/gone.tiff", false));

      serve(() => new Response(new Uint8Array(4), { headers: { "content-length": String(51 * 1024 * 1024) } }));
      const huge = yield* Effect.flip(decodeImagePreview("/huge.tiff", false));

      expect([missing.message, huge.message]).toEqual(["This file could not be loaded.", "This image is too large to preview."]);
    }),
  );

  it.effect("gives up after 30 seconds without an answer from the decoder", () =>
    Effect.gen(function* () {
      const workers = installDecoderWorker("silence");
      serve(() => new Response(new Uint8Array([1, 2, 3])));

      const fiber = yield* Effect.forkChild(Effect.flip(decodeImagePreview("/slow.heic", true)));
      yield* Effect.yieldNow;
      yield* TestClock.adjust("30 seconds");
      const error = yield* Fiber.join(fiber);

      expect(error).toBeInstanceOf(ImagePreviewError);
      expect(error.message).toBe("This image took too long to decode.");
      expect(workers[0]!.terminated).toBe(true);
    }),
  );
});
