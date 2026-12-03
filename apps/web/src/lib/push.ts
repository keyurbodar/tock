import { createSignal } from "solid-js"
import { rpc } from "./rpc"

/**
 * Web push: this browser subscribes with the server's VAPID key (from /api/status) and hands the subscription to the
 * Durable Object (push.subscribe), which pushes when no tab is open. The service worker (public/sw.js) shows it and a
 * tap opens the chat. Asking for permission needs a click, so the centre offers it; a browser that already allowed
 * notifications re-subscribes silently on load.
 */
const supported = typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window
const [permission, setPermission] = createSignal<NotificationPermission | "unsupported">(supported ? Notification.permission : "unsupported")
const [key, setKey] = createSignal<string | null>(null)

/** Whether the centre should offer "Turn on notifications": supported, the server can push, and not yet decided. */
export const canOfferPush = () => permission() === "default" && key() !== null

const bytes = (base64url: string) => {
  const raw = atob(base64url.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(base64url.length / 4) * 4, "="))
  return Uint8Array.from(raw, (char) => char.charCodeAt(0))
}
const b64 = (buffer: ArrayBuffer | null) => (buffer ? btoa(String.fromCharCode(...new Uint8Array(buffer))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") : "")

async function subscribe() {
  const vapid = key()
  if (!vapid) return
  const registration = await navigator.serviceWorker.ready
  const existing = await registration.pushManager.getSubscription()
  const subscription = existing ?? (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(vapid) }))
  await rpc.call("push.subscribe", {
    endpoint: subscription.endpoint,
    p256dh: b64(subscription.getKey("p256dh")),
    auth: b64(subscription.getKey("auth")),
    label: navigator.userAgent.slice(0, 80),
  })
}

/** Called once after sign-in: learns the server's key and keeps an allowed browser subscribed. */
export async function initPush() {
  if (!supported) return
  const status = await fetch("/api/status", { credentials: "same-origin", signal: AbortSignal.timeout(10_000) }).then((response) => (response.ok ? response.json() : null)).catch(() => null) as { pushPublicKey?: string | null } | null
  setKey(status?.pushPublicKey ?? null)
  if (Notification.permission === "granted") await subscribe().catch(() => undefined)
}

/** From a click: asks the browser, then subscribes. */
export async function enablePush() {
  if (!supported) return
  setPermission(await Notification.requestPermission())
  if (permission() === "granted") await subscribe().catch(() => undefined)
}
