import "./index.css"
import { QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider } from "@tanstack/react-router"
import { ChannelIcon, ChannelTone, MAIN_THREAD_ID, type NeedsKind } from "@kiko/protocol"
import * as Schema from "effect/Schema"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import {
  createHotSnapshotWriter,
  readHotSnapshot,
  toHotEntryPreview,
  toHotSessionSummary,
  type HotEntryPreview,
  type HotSessionSummary,
} from "~/lib/hot-snapshot"
import { ErrorBoundary } from "~/components/ui/error-boundary"
import { toast } from "~/components/ui"
import { installContextChipPalette } from "~/lib/context-chips"
import { installKeyboardFocusModality } from "~/lib/keyboard-focus"
import { initTheme } from "~/lib/theme"
import { CACHE_SCHEMA_VERSION } from "~/lib/idb"
import { installGlobalChunkRecovery } from "~/lib/lazyWithRetry"
import { getBackendConfig, subscribeBackendConfig } from "~/lib/backend-config"
import { KikoAuthProvider, resolveClerkPublishableKey } from "~/lib/clerk"
import { queryClient } from "~/lib/query-client"
import { router } from "~/router"
import { installLiveResize } from "~/shell/resize"
import { bootApp, noMeta, useAppStore, type Session } from "~/state/app-store"

interface KikoPreload {
  readonly at: number
  readonly sessions: Promise<unknown>
}

declare global {
  interface Window {
    __kikoPreload?: KikoPreload
  }
}

const isChannelIcon = Schema.is(ChannelIcon)
const isChannelTone = Schema.is(ChannelTone)
const isNeedsKind = (value: string): value is NeedsKind =>
  value === "approval" || value === "question" || value === "secret" || value === "feedback"

function hydrateFromHotSnapshot(): void {
  const hot = readHotSnapshot()
  const state = useAppStore.getState()
  if (!hot || hot.sessions.length === 0 || state.sessionsLoaded) return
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
      ...noMeta,
      title: item.title,
      icon: item.icon && isChannelIcon(item.icon) ? item.icon : null,
      tone: item.tone && isChannelTone(item.tone) ? item.tone : null,
      unread: item.unread === true,
    },
  }))
  useAppStore.setState((s) => (s.sessionsLoaded ? s : { sessions, sessionsLoaded: true }))
}

function installPreloadHandoff(): void {
  const preload = window.__kikoPreload
  if (!preload || typeof window.fetch !== "function") return
  const nativeFetch = window.fetch.bind(window)
  let consumed = false
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.pathname : input.url
    if (!consumed && url === "/api/sessions" && Date.now() - preload.at < 15_000) {
      consumed = true
      window.fetch = nativeFetch
      delete window.__kikoPreload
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
    const state = useAppStore.getState()
    if (state.sessions.length === 0) return null
    const summaries: HotSessionSummary[] = []
    for (const session of state.sessions) {
      const summary = toHotSessionSummary(session)
      if (summary) summaries.push(summary)
    }
    const activeId = state.activeThreadId || MAIN_THREAD_ID
    const thread = state.committed[activeId]
    const slice = (thread?.entries ?? []).slice(-12)
    const previews: HotEntryPreview[] = []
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

  useAppStore.subscribe((state, prev) => {
    if (
      state.sessions !== prev.sessions ||
      state.activeThreadId !== prev.activeThreadId ||
      state.committed[state.activeThreadId] !== prev.committed[prev.activeThreadId]
    ) {
      writer.schedule()
    }
  })
}

async function start(): Promise<void> {
  installGlobalChunkRecovery(() => {
    toast.info("A new version of Kiko is ready. Reload to update.")
  })
  initTheme()
  installContextChipPalette()
  installKeyboardFocusModality()
  installLiveResize(150)
  if (import.meta.env.VITE_FIXTURES) {
    try {
      const { installFixtures } = await import("./fixtures/install")
      installFixtures()
    } catch (err) {
      console.error("[fixtures] Failed to install fixtures, continuing boot:", err)
    }
  } else {
    installPreloadHandoff()
    hydrateFromHotSnapshot()
    installHotSnapshotSync()
    if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
      void navigator.serviceWorker
        .getRegistrations()
        .then((regs) => Promise.all(regs.map((r) => r.unregister())))
        .catch(() => undefined)
    }
  }

  const startLiveBackend = () => {
    void import("./lib/live-sync")
    bootApp()
  }

  const needsAuthBackend = Boolean(resolveClerkPublishableKey()) && !getBackendConfig()
  if (needsAuthBackend) {
    const unsub = subscribeBackendConfig(() => {
      if (getBackendConfig()) {
        unsub()
        startLiveBackend()
      }
    })
  } else {
    startLiveBackend()
  }

  const rootEl = document.getElementById("app")
  if (rootEl) {
    rootEl.innerHTML = ""
    createRoot(rootEl).render(
      <StrictMode>
        <KikoAuthProvider>
          <QueryClientProvider client={queryClient}>
            <ErrorBoundary variant="page" label="Kiko">
              <RouterProvider router={router} />
            </ErrorBoundary>
          </QueryClientProvider>
        </KikoAuthProvider>
      </StrictMode>,
    )
  }
}

void start().catch((err) => {
  console.error("[boot] Fatal startup error:", err)
  const rootEl = document.getElementById("app")
  if (rootEl) {
    const msg = err instanceof Error ? err.message : String(err)
    rootEl.innerHTML = `<div class="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-primary"><img src="/brand/yuki-fuji.svg" alt="Yuki" class="size-14"/><p class="m-0 text-body font-medium">Yuki hit a startup snag</p><p class="m-0 max-w-[420px] text-footnote text-secondary">${msg.replace(/[<>&]/g, "")}</p><button onclick="location.reload()" class="mt-2 h-[34px] cursor-pointer rounded-sm border-0 bg-accent px-4 text-footnote font-medium text-white">Reload</button></div>`
  }
})
