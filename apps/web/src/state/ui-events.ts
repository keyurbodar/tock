import * as Effect from "effect/Effect"
import * as PubSub from "effect/PubSub"
import * as Stream from "effect/Stream"

/** Typed UI-level events replacing untyped `window.dispatchEvent(new CustomEvent("tock:*"))` strings. */
export type UiEvent =
  | { readonly type: "send-failed"; readonly sessionId: string; readonly text: string }
  | { readonly type: "composer-fill"; readonly text: string }
  | { readonly type: "composer-empty"; readonly empty: boolean }
  | { readonly type: "composer-page-scroll"; readonly phase: "down" | "up" | "release"; readonly key?: string }
  | { readonly type: "transcript-all" }
  | { readonly type: "transcript-windowed" }
  | { readonly type: "hold" }

export const uiEvents: PubSub.PubSub<UiEvent> = Effect.runSync(PubSub.unbounded<UiEvent>())

export const uiEventStream: Stream.Stream<UiEvent> = Stream.fromPubSub(uiEvents)

export function emitUiEvent(event: UiEvent): void {
  Effect.runSync(PubSub.publish(uiEvents, event))
  // Bridge to legacy DOM listeners in components not yet migrated off CustomEvent.
  if (typeof window !== "undefined" && event.type === "send-failed") {
    window.dispatchEvent(new CustomEvent("tock:send-failed", { detail: { sessionId: event.sessionId, text: event.text } }))
  }
}
