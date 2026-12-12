
import * as Effect from "effect/Effect"
import * as HttpClient from "effect/http/HttpClient"
import * as HttpClientRequest from "effect/http/HttpClientRequest"
import * as Schema from "effect/Schema"
import * as Option from "effect/Option"
import * as SubscriptionRef from "effect/SubscriptionRef"
import { BackendConfig, type StoredBackend, throughGateway } from "~/backend/BackendConfig"
import { runtime } from "./runtime"

export type BackendConnectionConfig = StoredBackend

/** The signed-in user's stored backend, read from the BackendConfig service. */
export function getBackendConfig(): BackendConnectionConfig | null {
  return Option.getOrNull(runtime.runSync(Effect.flatMap(BackendConfig, (config) => SubscriptionRef.get(config.current))))
}

/**
 * Whether the app is talking to a cross-origin user backend (app.kiko.works -> user.workers.dev). Through the gateway
 * it is same-origin, and the gateway's session cookie authorizes plain links, images and frames.
 */
export function isCrossOriginBackend(): boolean {
  const cfg = getBackendConfig()
  if (!cfg || typeof window === "undefined" || throughGateway(cfg)) return false
  return cfg.backendOrigin !== window.location.origin
}

/** Resolve any backend API path (`/api/v1/...`, `/ws`, `/p/...`) against where the browser reaches the backend. */
export function resolveBackendUrl(path: string): string {
  if (/^https?:\/\//i.test(path) || /^wss?:\/\//i.test(path)) return path
  const cfg = getBackendConfig()
  if (cfg && !throughGateway(cfg)) {
    return `${cfg.backendOrigin}${path.startsWith("/") ? path : `/${path}`}`
  }
  return path
}

/** The access key a direct request carries; none through the gateway, which attaches it server-side. */
export function backendAccessKey(): string | null {
  const cfg = getBackendConfig()
  return cfg && !throughGateway(cfg) ? cfg.accessKey : null
}

export class BackendFileError extends Schema.TaggedError<BackendFileError>()("BackendFileError", {
  status: Schema.optionalKey(Schema.Number),
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  override get message(): string {
    return this.status === undefined ? "Could not reach your backend" : `HTTP ${this.status}`
  }
}

export const isBackendUnreachable = (error: unknown): boolean => Schema.is(BackendFileError)(error) && error.status === undefined

/** A file from the user's backend, with the access key attached when direct; refused answers fail with their status. */
export function backendBlob(path: string, signal?: AbortSignal): Promise<Blob> {
  const accessKey = backendAccessKey()
  const request = HttpClientRequest.get(resolveBackendUrl(path))
  return runtime.runPromise(
    Effect.gen(function* () {
      const response = yield* (yield* HttpClient.HttpClient).execute(accessKey ? HttpClientRequest.bearerToken(request, accessKey) : request)
      if (response.status < 200 || response.status >= 300) return yield* new BackendFileError({ status: response.status })
      return new Blob([yield* response.arrayBuffer], { type: response.headers["content-type"] ?? "" })
    }).pipe(Effect.mapError((cause) => (Schema.is(BackendFileError)(cause) ? cause : new BackendFileError({ cause })))),
    signal ? { signal } : undefined,
  )
}

/** Download a file from the active backend, attaching Bearer auth via Blob when cross-origin. */
export async function downloadBackendFile(path: string, filename: string): Promise<void> {
  if (typeof document === "undefined") return
  const triggerAnchor = (href: string) => {
    const anchor = document.createElement("a")
    anchor.href = href
    anchor.download = filename
    anchor.rel = "noopener"
    document.body.appendChild(anchor)
    anchor.click()
    document.body.removeChild(anchor)
  }
  if (!isCrossOriginBackend()) {
    triggerAnchor(resolveBackendUrl(path))
    return
  }
  const objectUrl = URL.createObjectURL(await backendBlob(path))
  try {
    triggerAnchor(objectUrl)
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000)
  }
}
