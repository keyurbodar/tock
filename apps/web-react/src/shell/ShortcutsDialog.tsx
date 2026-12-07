import { Dialog } from "@base-ui/react/dialog"
import { Keyboard, X } from "lucide-react"
import { useWorkspaceStore } from "~/state/workspace-store"

const isMac =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform)
const MOD = isMac ? "⌘" : "Ctrl"

const SHORTCUT_GROUPS: readonly {
  readonly heading: string
  readonly items: readonly { readonly keys: readonly string[]; readonly label: string }[]
}[] = [
  {
    heading: "Navigation & Workspace",
    items: [
      { keys: [MOD, "K"], label: "Open command palette" },
      { keys: [MOD, "B"], label: "Toggle channels sidebar" },
      { keys: [MOD, "."], label: "Toggle right workspace sidebar" },
      { keys: [MOD, "N"], label: "Start a new channel" },
      { keys: [MOD, "/"], label: "Show keyboard shortcuts" },
    ],
  },
  {
    heading: "Quick Peek & Dialogs",
    items: [
      { keys: ["←", "→"], label: "Step through Quick Peek items" },
      { keys: ["Esc"], label: "Close active dialog or menu" },
    ],
  },
]

export function ShortcutsDialog() {
  const open = useWorkspaceStore((s) => s.shortcutsOpen)
  const setOpen = useWorkspaceStore((s) => s.setShortcutsOpen)

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-backdrop fixed inset-0 z-50 transition-opacity duration-fast" />
        <Dialog.Popup className="glass-dialog fixed top-1/2 left-1/2 z-50 w-[min(440px,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 border border-hairline p-5 text-primary outline-none">
          <div className="flex items-center justify-between gap-2 pb-3">
            <div className="flex items-center gap-2">
              <Keyboard className="size-4 text-secondary" />
              <Dialog.Title className="text-heading font-semibold text-primary">
                Keyboard shortcuts
              </Dialog.Title>
            </div>
            <Dialog.Close
              aria-label="Close shortcuts dialog"
              className="flex size-7 items-center justify-center rounded-lg text-muted transition-colors hover:bg-fill-ghost-hover hover:text-primary"
            >
              <X className="size-4" />
            </Dialog.Close>
          </div>

          <Dialog.Description className="sr-only">
            Reference of global keyboard shortcuts available in Tock.
          </Dialog.Description>

          <div className="flex flex-col gap-4">
            {SHORTCUT_GROUPS.map((group) => (
              <div key={group.heading} className="flex flex-col gap-1.5">
                <div className="text-2xs font-medium uppercase text-muted">
                  {group.heading}
                </div>
                <div className="flex flex-col divide-y divide-hairline overflow-hidden rounded-xl border border-hairline bg-surface-1">
                  {group.items.map((item) => (
                    <div
                      key={item.label}
                      className="flex items-center justify-between gap-3 px-3 py-2"
                    >
                      <span className="text-footnote text-secondary">{item.label}</span>
                      <div className="flex shrink-0 items-center gap-1">
                        {item.keys.map((key) => (
                          <kbd
                            key={key}
                            className="inline-flex min-w-6 items-center justify-center rounded-md border border-line bg-surface-2 px-1.5 py-0.5 font-mono text-2xs font-medium text-primary"
                          >
                            {key}
                          </kbd>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
