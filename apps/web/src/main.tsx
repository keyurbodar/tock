import "./index.css"
import * as Schema from "effect/Schema"
import { createEffect, createRoot, snapshot } from "solid-js"
import { render } from "@solidjs/web"
import { ChannelIcon, ChannelTone, MAIN_THREAD_ID, type NeedsKind } from "@tock/protocol"
import { installLiveResize } from "./shell/resize"
import { App } from "./app"
import { app, selectedChat, setApp, type Session } from "./state/app"
import { prefetchThreadRoute } from "./router"
import {
  createHotSnapshotWriter,
  readHotSnapshot,
  toHotEntryPreview,
  toHotSessionSummary,
  type HotEntryPreview,
  type HotSessionSummary,
} from "./lib/hot-snapshot"
import { CACHE_SCHEMA_VERSION } from "./lib/idb"
import { reportVitals } from "./lib/vitals"
import { trackModality } from "./lib/modality"
import { applyContextChipPalette } from "./lib/context-chips"
import { installServiceWorker } from "./lib/update"
import { installFixtureFetch } from "./fixtures/fetch"

interface TockPreload {
  readonly at: number
  readonly sessions: Promise<unknown>
}

declare global {
  interface Window {
    __tockPreload?: TockPreload
  }
}

const isChannelIcon = Schema.is(ChannelIcon)
const isChannelTone = Schema.is(ChannelTone)
const isNeedsKind = (value: string): value is NeedsKind =>
  value === "approval" || value === "question" || value === "secret" || value === "feedback"

function hydrateFromHotSnapshot(): void {
  const hot = readHotSnapshot()
  if (!hot || hot.sessions.length === 0 || app.sessionsLoaded) return
  const sessions: Session[] = hot.sessions.map((item) => ({
    id: item.id,
    title: item.title,
    preview: item.preview ?? "",
    messageCount: 0,
    updatedAt: item.updatedAt,
    busy: item.busy === true,
    status: item.needs ? "needs" : item.busy ? "working" : "idle",
    plainTitle: item.title,
    needs: item.needs ?? null,
    needsKind: item.needsKind && isNeedsKind(item.needsKind) ? item.needsKind : null,
    meta: {
      title: item.title,
      titleSource: null,
      icon: item.icon && isChannelIcon(item.icon) ? item.icon : null,
      tone: item.tone && isChannelTone(item.tone) ? item.tone : null,
      readAt: 0,
      pinned: false,
      pinnedAt: null,
      archived: false,
      settledAt: null,
      unread: item.unread === true,
      folder: null,
      snoozedUntil: null,
    },
  }))
  setApp((s) => {
    if (s.sessionsLoaded) return
    s.sessions = sessions
    s.sessionsLoaded = true
  })
}

/**
 * Hands off the early `<head>` `fetch("/api/sessions")` fired by `index.html` to `boot()` without duplicating the
 * network request, then restores native `window.fetch` immediately after the single handoff.
 */
function installPreloadHandoff(): void {
  const preload = window.__tockPreload
  if (!preload || typeof window.fetch !== "function") return
  const nativeFetch = window.fetch.bind(window)
  let consumed = false
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.pathname : input.url
    if (!consumed && url === "/api/sessions" && Date.now() - preload.at < 15_000) {
      consumed = true
      window.fetch = nativeFetch
      delete window.__tockPreload
      return preload.sessions.then((data) => {
        if (data === null || data === undefined) return nativeFetch(input, init)
        return new Response(JSON.stringify(data), {
          status: 200,
          headers: { "content-type": "application/json" },
        })
      })
    }
    return nativeFetch(input, init)
  }) as typeof window.fetch
}

function installHotSnapshotSync(): void {
  const writer = createHotSnapshotWriter(() => {
    const sessions = snapshot(app.sessions)
    if (sessions.length === 0) return null
    const summaries: HotSessionSummary[] = []
    for (const session of sessions) {
      const summary = toHotSessionSummary(session)
      if (summary) summaries.push(summary)
    }
    const activeId = selectedChat() ?? MAIN_THREAD_ID
    const thread = app.threads[activeId]
    const rawEntries = thread ? snapshot(thread.entries) : []
    const previews: HotEntryPreview[] = []
    const slice = rawEntries.slice(-12)
    for (let i = 0; i < slice.length; i++) {
      const preview = toHotEntryPreview(slice[i], i)
      if (preview) previews.push(preview)
    }
    return {
      schemaVersion: CACHE_SCHEMA_VERSION,
      sessions: summaries,
      active: { id: activeId, entries: previews },
    }
  })

  createRoot(() => {
    createEffect(
      () => {
        const activeId = selectedChat() ?? MAIN_THREAD_ID
        return [app.sessions.length, app.sessions[0]?.updatedAt, activeId, app.threads[activeId]?.entries.length] as const
      },
      () => writer.schedule(),
    )
  })
}

if (import.meta.env.VITE_FIXTURES) installFixtureFetch()
else installPreloadHandoff()

hydrateFromHotSnapshot()
void prefetchThreadRoute()
trackModality()
applyContextChipPalette()

const root = document.getElementById("app")!
// Remove the synchronous L0 boot skeleton painted by index.html right before Solid mounts the real shell.
document.getElementById("tock-l0")?.remove()
render(() => <App />, root)

installHotSnapshotSync()
installLiveResize()
reportVitals()
if (!import.meta.env.VITE_FIXTURES && import.meta.env.PROD) installServiceWorker()
