/**
 * Change channel icon: Duet's picker dialog (screen 07). A preview of the glyph in its colour, the icon grid (eight to a
 * row, 44px cells, the chosen one ringed), Duet's ten colours as swatches (the chosen one ringed), Cancel and Save. Save
 * writes the channel's icon and tone; the glyph and your bubble in that channel take the colour at once.
 */
import { createEffect, createSignal, For } from "solid-js"
import { CHANNEL_ICONS, type ChannelTone } from "@tock/protocol"
import { Dialog, DialogPopup, DialogTitle } from "~/components/ui/dialog"
import { Button, Pressable } from "~/components/ui/button"
import { Icon, type DuetName } from "~/components/ui/icon"
import { cn } from "~/lib/utils"
import { DUET_COLOR, glyphOf, inkOf, type DuetColor } from "../lib/glyph"
import { updateThread } from "../state/app"
import { picking, setPicking } from "./thread-menu"

/** Duet's colours in its picker's order, each with the Tock tone it is saved as (clay is no tone). */
const COLORS: readonly { color: DuetColor; label: string; swatch: string }[] = [
  { color: "rose", label: "Fig", swatch: "bg-channel-rose" },
  { color: "clover", label: "Coral", swatch: "bg-channel-clover" },
  { color: "jade", label: "Peach", swatch: "bg-channel-jade" },
  { color: "clay", label: "Clay", swatch: "bg-channel-clay" },
  { color: "ochre", label: "Pencil", swatch: "bg-channel-ochre" },
  { color: "cactus", label: "Matcha", swatch: "bg-channel-cactus" },
  { color: "mineral", label: "Mineral", swatch: "bg-channel-mineral" },
  { color: "plum", label: "Cloud", swatch: "bg-channel-plum" },
  { color: "cornflower", label: "Sky", swatch: "bg-channel-cornflower" },
  { color: "heather", label: "Heather", swatch: "bg-channel-heather" },
]
const toneOf = (color: DuetColor): ChannelTone | null => (Object.entries(DUET_COLOR).find(([, value]) => value === color)?.[0] as ChannelTone | undefined) ?? null
const colorOf = (tone: ChannelTone | null | undefined): DuetColor => (tone ? DUET_COLOR[tone] : "clay")
const label = (name: string) => name.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase())

export function IconPicker() {
  const [icon, setIcon] = createSignal<DuetName>("pencil-simple")
  const [color, setColor] = createSignal<DuetColor>("clay")
  const open = () => Boolean(picking())
  // Opening on a channel starts from its current icon and colour.
  createEffect(picking, (session) => {
    if (!session) return
    setIcon(glyphOf(session).icon)
    setColor(colorOf(session.meta.tone))
  })
  const save = () => {
    const session = picking()
    if (session) void updateThread(session.id, { icon: icon(), tone: toneOf(color()) })
    setPicking(undefined)
  }
  return (
    <Dialog open={open()} onOpenChange={(next: boolean) => void (next || setPicking(undefined))}>
      <DialogPopup class="max-w-130" showCloseButton={false}>
        <div class="flex items-start gap-sm px-6 pt-4.5">
          <DialogTitle class="min-w-0 flex-1 text-title font-header text-primary">Change channel icon</DialogTitle>
          <Button size="icon-sm" variant="ghost" aria-label="Close" onClick={() => setPicking(undefined)}>
            <Icon class="size-5" name="x" />
          </Button>
        </div>
        <div class="flex flex-col items-center gap-lg px-6 pt-4 pb-6">
          <span class={cn("grid size-16 place-items-center", inkOf(color()))}>
            <Icon name={icon()} variant="duet" class="size-15" />
          </span>
          <div class="flex w-full flex-col items-center gap-xs">
            <span class="text-body leading-none font-control text-primary">Icon</span>
            <div role="radiogroup" aria-label="Icon" class="grid w-full max-w-91.5 grid-cols-16 gap-0.5">
              <For each={CHANNEL_ICONS}>
                {(name) => (
                  <Pressable
                    role="radio"
                    aria-checked={icon() === name ? "true" : "false"}
                    aria-label={label(name)}
                    class={cn("col-span-2 flex h-11 min-w-0 items-center justify-center rounded-lg outline-none hover:bg-fill-ghost-hover focus-visible:shadow-focus aria-checked:ring-2 aria-checked:ring-stronger aria-checked:ring-inset", inkOf(color()))}
                    onClick={() => setIcon(name as DuetName)}
                  >
                    <Icon name={name as DuetName} variant="duet" class="size-6" />
                  </Pressable>
                )}
              </For>
            </div>
          </div>
          <div class="flex flex-col items-center gap-xs">
            <span class="text-body leading-none font-control text-primary">Color</span>
            <div role="radiogroup" aria-label="Color" class="grid grid-cols-5 gap-sm">
              <For each={COLORS}>
                {(each) => (
                  <Pressable
                    role="radio"
                    aria-checked={color() === each.color ? "true" : "false"}
                    aria-label={each.label}
                    class="group/sw flex size-11 items-center justify-center rounded-full outline-none focus-visible:shadow-focus"
                    onClick={() => setColor(each.color)}
                  >
                    <span class="flex size-9 items-center justify-center rounded-full border-2 border-transparent group-aria-checked/sw:border-stronger">
                      <span class={cn("size-7 rounded-full border", each.swatch)} />
                    </span>
                  </Pressable>
                )}
              </For>
            </div>
          </div>
        </div>
        <div class="flex justify-end gap-xs px-6 pb-6">
          <Button size="sm" variant="secondary" onClick={() => setPicking(undefined)}>
            Cancel
          </Button>
          <Button size="sm" variant="primary" onClick={save}>
            Save
          </Button>
        </div>
      </DialogPopup>
    </Dialog>
  )
}
