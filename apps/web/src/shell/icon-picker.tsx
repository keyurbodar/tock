/**
 * Change channel icon: Duet's picker dialog (screen 07). A preview of the glyph in its colour, the icon grid (eight to a
 * row, 44px cells, the chosen one ringed), Duet's ten colours as swatches (the chosen one ringed), Cancel and Save. Save
 * writes the channel's icon and tone; the glyph and your bubble in that channel take the colour at once.
 */
import { createEffect, createSignal, For } from "solid-js"
import { CHANNEL_ICONS, type ChannelTone } from "@tock/protocol"
import { Dialog, DialogClose, DialogPopup, DialogTitle } from "~/components/ui/dialog"
import { Button, buttonClass } from "~/components/ui/button"
import { Radio, RadioGroup } from "~/components/ui/radio"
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
          <DialogClose aria-label="Close" class={buttonClass("ghost", "icon-sm")}>
            <Icon class="size-5" name="x" />
          </DialogClose>
        </div>
        <div class="flex flex-col items-center gap-lg px-6 pt-4 pb-6">
          <span class={cn("grid size-16 place-items-center", inkOf(color()))}>
            <Icon name={icon()} variant="duet" class="size-15" />
          </span>
          <div class="flex w-full flex-col items-center gap-xs">
            <span class="text-body leading-none font-control text-primary">Icon</span>
            <RadioGroup aria-label="Icon" class="grid w-full max-w-91.5 grid-cols-16 gap-0.5" value={icon()} onValueChange={(name) => void (name && setIcon(name as DuetName))}>
              <For each={CHANNEL_ICONS}>
                {(name) => (
                  <Radio value={name} aria-label={label(name)} class={cn("col-span-2 flex h-11 min-w-0 items-center justify-center rounded-lg hover:bg-fill-ghost-hover data-checked:ring-2 data-checked:ring-stronger data-checked:ring-inset", inkOf(color()))}>
                    <Icon name={name as DuetName} variant="duet" class="size-6" />
                  </Radio>
                )}
              </For>
            </RadioGroup>
          </div>
          <div class="flex flex-col items-center gap-xs">
            <span class="text-body leading-none font-control text-primary">Color</span>
            <RadioGroup aria-label="Color" class="grid grid-cols-5 gap-sm" value={color()} onValueChange={(next) => void (next && setColor(next as DuetColor))}>
              <For each={COLORS}>
                {(each) => (
                  <Radio value={each.color} aria-label={each.label} class="flex size-11 items-center justify-center rounded-full">
                    <span class="flex size-9 items-center justify-center rounded-full border-2 border-transparent group-data-checked/radio:border-stronger">
                      <span class={cn("size-7 rounded-full border", each.swatch)} />
                    </span>
                  </Radio>
                )}
              </For>
            </RadioGroup>
          </div>
        </div>
        <div class="flex justify-end gap-xs px-6 pb-6">
          <DialogClose class={buttonClass("secondary", "sm")}>Cancel</DialogClose>
          <Button size="sm" variant="primary" onClick={save}>
            Save
          </Button>
        </div>
      </DialogPopup>
    </Dialog>
  )
}
