import { createSignal, For } from "solid-js"
import { cn } from "~/lib/utils"

const CATEGORIES = [
  {
    id: "smileys",
    icon: "😀",
    label: "Smileys & People",
    emojis: ["😀", "😃", "😄", "😁", "😆", "😅", "🤣", "😂", "🙂", "😉", "😊", "😇", "🥰", "😍", "🤩", "😘", "😋", "😛", "😜", "🤪", "🤗", "🤭", "🤫", "🤔", "🫡", "😐", "😏", "😌", "😔", "😴", "🤯", "🥳", "😎", "🤓", "😕", "😮", "😲", "😳", "🥺", "😢", "😭", "😤", "😡", "🥶", "🥵", "😱", "🫠", "😈"],
  },
  {
    id: "hands",
    icon: "👋",
    label: "Hands",
    emojis: ["👋", "🤚", "✋", "👌", "🤌", "✌️", "🤞", "🤟", "🤘", "🤙", "👍", "👎", "✊", "👊", "👏", "🙌", "🫶", "🤝", "🙏", "💪", "👀", "🧠", "🫡", "💯"],
  },
  {
    id: "hearts",
    icon: "❤️",
    label: "Hearts",
    emojis: ["❤️", "🩷", "🧡", "💛", "💚", "💙", "🩵", "💜", "🖤", "🤍", "💔", "❤️‍🔥", "💕", "💖", "💗", "💘", "💝", "✨", "🔥", "⚡", "💫", "🌟", "🎉", "🎊"],
  },
  {
    id: "animals",
    icon: "🐱",
    label: "Animals & Nature",
    emojis: ["🐶", "🐱", "🐭", "🦊", "🐻", "🐼", "🐨", "🦁", "🐸", "🐵", "🦄", "🐝", "🦋", "🐙", "🐳", "🦖", "🌸", "🌺", "🌻", "🌿", "🍀", "🌈", "☀️", "🌙"],
  },
  {
    id: "food",
    icon: "🍕",
    label: "Food & Drink",
    emojis: ["☕", "🍵", "🧋", "🍺", "🥂", "🍕", "🍔", "🍟", "🌮", "🍣", "🍜", "🍩", "🍪", "🍰", "🧁", "🍫", "🍿", "🥑", "🍓", "🍑", "🍒", "🍋", "🍉", "🍎"],
  },
  {
    id: "objects",
    icon: "🚀",
    label: "Objects & Symbols",
    emojis: ["🚀", "🛸", "💻", "⌨️", "📱", "🔧", "⚙️", "🧪", "🔬", "📦", "📌", "📎", "📝", "📚", "🎯", "🏆", "🥇", "🎵", "🎮", "🧩", "✅", "❌", "⚠️", "💡"],
  },
] as const

export function EmojiPickerGrid(props: { selected?: string; onSelect: (emoji: string) => void }) {
  const [cat, setCat] = createSignal(0)
  const current = () => CATEGORIES[cat()] ?? CATEGORIES[0]
  return (
    <div
      class="flex w-[min(276px,calc(100vw-24px))] flex-col overflow-hidden rounded-2xl border border-border bg-popover text-popover-foreground shadow-[var(--tk-elevation-floating)]"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div class="flex items-center gap-0.5 border-b border-border px-2 py-1.5">
        <For each={CATEGORIES}>
          {(item, index) => (
            <button
              type="button"
              aria-label={item.label}
              onClick={() => setCat(index())}
              class={cn(
                "flex size-7 items-center justify-center rounded-md text-[15px] transition-colors hover:bg-[var(--tk-overlay-hover)]",
                cat() === index() && "bg-[var(--tk-overlay-pressed)]",
              )}
            >
              {item.icon}
            </button>
          )}
        </For>
      </div>
      <div class="px-2.5 pt-2 pb-1 text-[11px] font-medium text-muted-foreground">{current().label}</div>
      <div class="grid max-h-[210px] grid-cols-8 gap-0.5 overflow-y-auto px-2 pb-2">
        <For each={current().emojis}>
          {(emoji) => (
            <button
              type="button"
              onClick={() => props.onSelect(emoji)}
              class={cn(
                "flex size-8 items-center justify-center rounded-lg text-[18px] transition-transform duration-100 hover:scale-115 hover:bg-[var(--tk-overlay-hover)] active:scale-95",
                props.selected === emoji && "bg-[var(--tk-overlay-pressed)] ring-1 ring-[var(--tk-accent)]",
              )}
            >
              {emoji}
            </button>
          )}
        </For>
      </div>
    </div>
  )
}
