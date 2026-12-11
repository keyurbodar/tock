import "./index.css"
import { QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider } from "@tanstack/react-router"
import { ChannelIcon, ChannelTone, MAIN_THREAD_ID, type NeedsKind } from "@kiko/protocol"
import * as Schema from "effect/Schema"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import {
  clearHotSnapshot,
  createHotSnapshotWriter,
  readHotSnapshot,
  toHotEntryPreview,
  toHotSessionSummary,
  type HotEntryPreview,
  type HotSessionSummary,
} from "~/lib/hot-snapshot"
import { ErrorBoundary } from "~/components/ui/error-boundary"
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

declare global {
  interface Window {
    __kikoBooted?: boolean
    /** Set by index.html's feature check: the browser is below the build target, and a screen already says so. */
    __kikoUnsupported?: boolean
  }
}

const fixturesEnabled = import.meta.env.VITE_FIXTURES === "1" || import.meta.env.VITE_FIXTURES === "true"
const HOT_SNAPSHOT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

function showBootError(err: unknown): void {
  const rootEl = document.getElementById("app")
  if (!rootEl) return
  const msg = err instanceof Error ? err.message : String(err)
  rootEl.innerHTML = `<div class="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-primary"><img src="/brand/yuki-fuji.svg" alt="Yuki" class="size-14"/><p class="m-0 text-body font-medium">Yuki hit a startup snag</p><p class="m-0 max-w-[420px] text-footnote text-secondary">${msg.replace(/[<>&]/g, "")}</p><button onclick="location.reload()" class="mt-2 h-[34px] cursor-pointer rounded-sm border-0 bg-accent px-4 text-footnote font-medium text-white">Reload</button></div>`
}

const isChannelIcon = Schema.is(ChannelIcon)
const isChannelTone = Schema.is(ChannelTone)
const isNeedsKind = (value: string): value is NeedsKind =>
  value === "approval" || value === "question" || value === "secret" || value === "feedback"

function hydrateFromHotSnapshot(): void {
  const hot = readHotSnapshot()
  const state = useAppStore.getState()
  if (!hot || hot.sessions.length === 0 || state.sessionsLoaded) return
  // Age + owner check: never trust a stale snapshot, or one left behind by a
  // previous signed-out user on this browser (auth on but no backend owner).
  if (Date.now() - hot.savedAt > HOT_SNAPSHOT_MAX_AGE_MS) {
    clearHotSnapshot()
    return
  }
  if (resolveClerkPublishableKey() && !getBackendConfig()) {
    clearHotSnapshot()
    return
  }
  const sessions: Session[] = hot.sessions.map((item) => ({
    id: item.id,
    title: item.title,
    preview: item.preview ?? "",
    messageCount: typeof item.messageCount === "number" ? item.messageCount : item.preview ? 1 : 0,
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
    if (state.sessionsLoaded && state.sessions.length === 0) {
      // Empty (e.g. after sign-out reset): drop the snapshot instead of leaving
      // the previous user's sessions behind for the next paint.
      clearHotSnapshot()
      return
    }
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
  if (window.__kikoUnsupported) return
  installGlobalChunkRecovery()
  initTheme()
  installContextChipPalette()
  installKeyboardFocusModality()
  installLiveResize(150)
  if (fixturesEnabled) {
    try {
      const { installFixtures } = await import("./fixtures/install")
      installFixtures()
    } catch (err) {
      console.error("[fixtures] Failed to install fixtures, continuing boot:", err)
    }
  } else {
    hydrateFromHotSnapshot()
    installHotSnapshotSync()
    if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
      void navigator.serviceWorker
        .getRegistrations()
        .then((regs) => Promise.all(regs.map((r) => r.unregister())))
        .catch(() => undefined)
    }
  }

  const authEnabled = Boolean(resolveClerkPublishableKey())
  // Sign-out / disconnect surfaces as a null backend: drop the hot snapshot.
  subscribeBackendConfig(() => {
    if (!getBackendConfig()) clearHotSnapshot()
  })

  let liveBackendStarted = false
  const canBootLiveBackend = (): boolean => {
    if (!authEnabled) return true
    // Auth on: only boot once a backend exists (written by the auth bridge
    // after sync/deploy for the signed-in user). The bridge masks any
    // mismatched-owner config before the shell can use it.
    return Boolean(getBackendConfig())
  }
  const startLiveBackend = async (): Promise<void> => {
    if (liveBackendStarted) return
    liveBackendStarted = true
    try {
      // Await registration before bootApp() so early appEvents are not dropped.
      await import("./lib/live-sync")
    } catch (err) {
      console.error("[boot] Failed to load live-sync, booting anyway:", err)
    }
    if (!canBootLiveBackend()) {
      liveBackendStarted = false
      waitForBackend()
      return
    }
    bootApp()
  }
  const waitForBackend = (): void => {
    const unsub = subscribeBackendConfig(() => {
      if (canBootLiveBackend()) {
        unsub()
        void startLiveBackend()
      }
    })
  }

  if (canBootLiveBackend()) {
    void startLiveBackend()
  } else {
    waitForBackend()
  }

  const rootEl = document.getElementById("app")
  if (rootEl) {
    rootEl.innerHTML = ""
    createRoot(rootEl, {
      onUncaughtError: (error) => {
        console.error("[boot] Uncaught render error:", error)
        showBootError(error)
      },
    }).render(
      <StrictMode>
        <ErrorBoundary variant="page" label="Kiko">
          <KikoAuthProvider>
            <QueryClientProvider client={queryClient}>
              <RouterProvider router={router} />
            </QueryClientProvider>
          </KikoAuthProvider>
        </ErrorBoundary>
      </StrictMode>,
    )
    window.__kikoBooted = true
  }
}

void start().catch((err) => {
  console.error("[boot] Fatal startup error:", err)
  showBootError(err)
})
