import { limits } from "~/lib/limits"
import { MAIN_THREAD_ID } from "@tock/protocol"
import { createEffect, createMemo, createSignal, For, onCleanup, Show, untrack } from "solid-js"
import { Icon } from "~/components/ui/icon"
import { createAttachments } from "./attachments"
import { useNavigate, useParams } from "@solidjs/router"
import { app, clearError, isThreadId, isWorking, send, setSelectedChat, subscribe, titleOf } from "../state/app"
import { ThreadErrorBanner } from "~/components/chat/thread-error-banner"
import { dismissThreadErrorBannerForSession, getThreadErrorBannerKey, isThreadErrorBannerDismissedForSession, shouldShowThreadErrorBanner } from "@tock/client/chat/ThreadErrorBanner"
import { attach, Composer, fillComposer } from "./composer"
import { ComposerPendingUserInputPanel } from "./cards/question-dock"
import { answerWithText, pendingQuestion, registerTextAnswer } from "./cards/pending"
import { Header } from "./header"
import { holdFrame } from "../shell/resize"
import { glyphOf } from "../lib/glyph"
import type { OrbStatus } from "~/components/ui/orb"
import { Transcript } from "./transcript"
import { Boundary } from "../shell/boundary"
import { followupsIn } from "./items"
import { Followups } from "./followups"
import { LinkMenu } from "./link"
import { MessageActionsHost } from "~/components/chat/message"
import { quoteFor, setQuote, withQuote } from "./quote"

/** A send while a reply is docked leads with its quote, and the dock clears. */
const sendReply = (sessionId: string, text: string) => {
  void send(sessionId, withQuote(quoteFor(sessionId), text))
  setQuote(sessionId, undefined)
}

export function Thread() {
  const params = useParams<{ id: string }>()
  const navigate = useNavigate()
  // The route is the one source of which chat is open: the store reads this signal instead of each module regexing the
  // pathname, so a search param or a nested route can no longer silently detach read receipts and the stream.
  createEffect(
    () => params.id,
    (id) => {
      // A route that names no chat (a mistyped /t/…) goes home instead of starting one the sidebar would then list.
      if (!isThreadId(id)) return void navigate("/", { replace: true })
      holdFrame("switch")
      setSelectedChat(id)
      void untrack(() => subscribe(id))
    },
  )
  onCleanup(() => setSelectedChat(undefined))
  const state = () => app.threads[params.id]
  const [kept, setKept] = createSignal<string[]>([])
  let recent: string[] = []
  createEffect(
    () => params.id,
    (id) => {
      // Stable order: a kept chat's DOM never moves (moving a whole transcript re-lays it out). Recency lives apart and
      // only decides which chat leaves when a new one needs a slot.
      recent = [id, ...recent.filter((other) => other !== id)]
      setKept((list) => {
        const live = list.filter((other) => app.threads[other] || other === id)
        if (live.includes(id)) return live
        const next = [...live, id]
        while (next.length > limits["threads-mounted"]) {
          const drop = [...next].sort((a, b) => recent.indexOf(b) - recent.indexOf(a))[0]!
          next.splice(next.indexOf(drop), 1)
          const tray = attachmentsByChat.get(drop)
          if (tray && tray.items().length === 0) attachmentsByChat.delete(drop)
        }
        return next
      })
    },
  )
  const session = createMemo(() => app.sessions.find((s) => s.id === params.id))
  createEffect(
    () => titleOf(session()),
    (title) => void (document.title = `${title} · Tock`),
  )
  const status = (): OrbStatus | undefined => {
    const s = state()
    if (session()?.needs) return "needs"
    if (isWorking(s)) return "working"
    if (s?.live?.runFailure && s.live.runFailure.reason !== "aborted") return "failed"
    return undefined
  }
  /** t3code's ChatBannerLane: the thread's error, unless dismissed this session (a new error, or the same one later, shows again). */
  const [dismissTick, setDismissTick] = createSignal(0)
  const bannerKey = () => getThreadErrorBannerKey(params.id, state()?.error ?? null)
  const bannerError = () => {
    dismissTick()
    const error = state()?.error ?? null
    return shouldShowThreadErrorBanner(params.id, error, isThreadErrorBannerDismissedForSession(bannerKey())) ? error : null
  }
  const attachmentsByChat = new Map<string, ReturnType<typeof createAttachments>>()
  const attachmentsFor = (id: string) => {
    let tray = attachmentsByChat.get(id)
    if (!tray) {
      tray = createAttachments()
      attachmentsByChat.set(id, tray)
    }
    return tray
  }
  const attachments = () => attachmentsFor(params.id)
  const [dragging, setDragging] = createSignal(false)
  let depth = 0
  const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes("Files") ?? false
  const enter = (e: DragEvent) => {
    e.preventDefault()
    depth++
    setDragging(true)
  }
  return (
    <main
      id="main"
      tabindex="-1"
      data-backdrop-layer
      class="relative flex min-w-0 flex-1 flex-col overflow-x-clip bg-page"
      data-tone={params.id === MAIN_THREAD_ID ? "clay" : (session()?.meta.tone ?? "clay")}
      data-pane="thread"
      onDragEnter={(e) => hasFiles(e) && enter(e)}
      onDragOver={(e) => hasFiles(e) && e.preventDefault()}
      onDragLeave={(e) => hasFiles(e) && --depth <= 0 && ((depth = 0), setDragging(false))}
      onDrop={(e) => {
        if (!hasFiles(e)) return
        e.preventDefault()
        depth = 0
        setDragging(false)
        attach(attachments(), [...(e.dataTransfer?.files ?? [])])
      }}
    >
      <Header title={params.id === MAIN_THREAD_ID ? "Everything" : titleOf(session())} glyph={params.id !== MAIN_THREAD_ID && (session() || (state()?.entries.length ?? 0) > 0) ? glyphOf(session() ?? { id: params.id }) : undefined} status={status()} loading={!session() && !app.sessionsLoaded} shape={`title:${params.id}`} />
      <div class="absolute inset-x-0 top-(--workspace-topbar-height) z-30">
        <div class="chat-banner-lane pointer-events-none absolute top-0 z-30 flex flex-col">
          <ThreadErrorBanner
            error={bannerError()}
            onDismiss={() => {
              dismissThreadErrorBannerForSession(untrack(bannerKey))
              clearError(untrack(() => params.id))
              setDismissTick((tick) => tick + 1)
            }}
          />
        </div>
      </div>
      {/* Keep-alive: the last few chats you opened stay mounted (hidden, inert) with their scroll position, so going
          back to one is a 0ms visibility flip. Kept outside the empty-state Show so visiting an empty chat never
          destroys the mounted transcript pool. */}
      <For each={kept()} keyed={(id) => id}>
        {(id) => (
          <Show when={id() === params.id || (app.threads[id()]?.entries.length ?? 0) > 0}>
            <Boundary surface="transcript" hidden={id() !== params.id}>
              <Transcript state={app.threads[id()]} sessionId={id()} kept={id() !== params.id} />
            </Boundary>
          </Show>
        )}
      </For>
      {/* One link menu for every kept transcript: it drives a single controller, so it mounts once, not per switch. */}
      <LinkMenu />
      {/* And one reaction popover, "More" menu and tooltip for every message's action bar. */}
      <MessageActionsHost />
      <Boundary surface="composer">
        <Followups chat={params.id} set={followupsIn(state()?.entries ?? [])} working={isWorking(state())} onPick={fillComposer} />
        <Composer
          draftKey={params.id}
          channel={params.id !== MAIN_THREAD_ID && session()?.title ? titleOf(session()) : undefined}
          attachments={attachments()}
          working={isWorking(state())}
          onSend={(text) =>
            untrack(() => {
              // The chat this was sent in, read now: by the time an answer settles the reader may be in another one.
              const sessionId = params.id
              const handled = answerWithText(sessionId, text)
              if (handled === true) return
              if (handled instanceof Promise) void handled.then(() => sendReply(sessionId, text))
              else sendReply(sessionId, text)
            })
          }
          onEmptySend={() => void answerWithText(params.id, "")}
          dock={
            <Show when={app.threads[params.id]?.fresh === true && pendingQuestion(params.id)} keyed>
              {(ask) => <ComposerPendingUserInputPanel sessionId={params.id} ask={ask} answerWithText={(answer) => registerTextAnswer(params.id, answer)} />}
            </Show>
          }
        />
      </Boundary>
      <Show when={dragging()}>
        <div class="bg-backdrop pointer-events-none fixed inset-1.5 z-35 flex flex-col items-center justify-center gap-1 rounded-3xl text-center [&_b]:text-body [&_b]:font-medium [&_b]:text-accent [&>span:last-child]:text-caption [&>span:last-child]:text-secondary data-bad:bg-tint-red data-bad:[&_b]:text-danger" aria-hidden="true">
          <span class="flex mb-2 gap-0 [&_i]:grid [&_i]:place-items-center [&_i]:bg-neutral [&_i]:text-primary [&_i]:shadow-md [&_i]:-mx-1 [&_i]:h-14 [&_i]:w-11.5 [&_i]:rounded-xl [&_i]:transition-[rotate,translate] [&_i]:duration-snap [&_i]:ease-out [&_i:first-child]:translate-x-2.5 [&_i:first-child]:translate-y-1 [&_i:first-child]:-rotate-10 [&_i:first-child]:starting:translate-0 [&_i:first-child]:starting:rotate-0 [&_i:last-child]:-translate-x-2.5 [&_i:last-child]:translate-y-1 [&_i:last-child]:rotate-10 [&_i:last-child]:starting:translate-0 [&_i:last-child]:starting:rotate-0">
            <i><Icon class="size-4" name="file-pdf" /></i>
            <i><Icon class="size-4" name="image" /></i>
            <i><Icon class="size-4" name="file-text" /></i>
          </span>
          <b>Drop files here</b>
          <span>{`Images, PDFs, docs, code, audio and video, up to ${limits["file-mb"]} MB each`}</span>
        </div>
      </Show>
    </main>
  )
}

/** "/" is Everything: the main thread, at its own address. */
export function Home() {
  const navigate = useNavigate()
  queueMicrotask(() => navigate(`/t/${MAIN_THREAD_ID}`, { replace: true }))
  return <main id="main" class="flex-1 bg-page" data-pane="thread" />
}
