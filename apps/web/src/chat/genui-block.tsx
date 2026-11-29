import { createSignal, Show } from "solid-js"
import { Dynamic } from "@solidjs/web"
import { send } from "../state/app"
import { whenIdle } from "../lib/idle"
import type { GenUI } from "../genui/render"

/**
 * A "spec" fence in a reply: generative UI. The renderer is its own chunk (json-render core, the catalog's directives
 * and the components), warmed while the app is idle so a card never waits on it; until it lands the fence holds a quiet
 * box of the same width so nothing jumps when the card appears.
 */
const [Renderer, setRenderer] = createSignal<typeof GenUI>()
let loading: Promise<void> | undefined
export const loadGenUI = () => (loading ??= import("../genui/render").then((module) => void setRenderer(() => module.GenUI)))
whenIdle(() => void loadGenUI())

/** The fence the model writes (protocol genui/catalog GENUI_FENCE; repeated here so the catalog stays out of the main bundle). */
export const GENUI_FENCE = "spec"

const chatId = () => /^\/t\/([^/]+)/.exec(location.pathname)?.[1]

export function GenUIBlock(props: { source: string; live: boolean }) {
  void loadGenUI()
  return (
    <div class="tds-gen-host" data-react="genui" data-react-label="card">
      <Show when={Renderer()} fallback={<div class="tds-gen-wait" aria-busy="true" />}>
        {(component) => <Dynamic component={component()} source={props.source} live={props.live} host={{ send: (text: string) => { const id = chatId(); if (id) void send(id, text) } }} />}
      </Show>
    </div>
  )
}
