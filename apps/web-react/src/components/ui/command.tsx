import type { ComponentProps, HTMLAttributes, ReactNode } from "react"
import { Dialog as BaseDialog } from "@base-ui/react/dialog"
import { Command as CmdkCommand } from "cmdk"
import { Search } from "lucide-react"
import { cn } from "~/lib/utils"
import { DIALOG_BACKDROP_CLASS } from "./dialog"

export function formatCommandShortcut(keys: string, isApple?: boolean): string {
  const apple =
    isApple ??
    (typeof navigator !== "undefined" &&
      /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent))

  const tokens = keys
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean)

  const mapped = tokens.map((token) => {
    const lower = token.toLowerCase()
    if (lower === "mod" || lower === "cmd" || lower === "meta") return apple ? "⌘" : "Ctrl"
    if (lower === "ctrl" || lower === "control") return apple ? "⌃" : "Ctrl"
    if (lower === "alt" || lower === "option") return apple ? "⌥" : "Alt"
    if (lower === "shift") return apple ? "⇧" : "Shift"
    if (lower === "enter" || lower === "return") return "↵"
    if (lower === "escape" || lower === "esc") return "Esc"
    if (lower === "backspace") return apple ? "⌫" : "Backspace"
    return token.length === 1 ? token.toUpperCase() : token
  })

  return apple ? mapped.join("") : mapped.join("+")
}

export type CommandProps = ComponentProps<typeof CmdkCommand>

export function Command({ className, ...props }: CommandProps) {
  return (
    <CmdkCommand
      data-slot="command"
      className={cn(
        "flex h-full w-full min-h-0 flex-1 flex-col overflow-hidden text-primary outline-none",
        className,
      )}
      {...props}
    />
  )
}

export interface CommandDialogProps
  extends Pick<
    CommandProps,
    "label" | "shouldFilter" | "filter" | "defaultValue" | "value" | "onValueChange" | "loop" | "vimBindings"
  > {
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  title?: string
  description?: string
  className?: string
  commandClassName?: string
  children?: ReactNode
}

export function CommandDialog({
  open,
  defaultOpen,
  onOpenChange,
  title = "Command palette",
  description = "Search commands and actions",
  label,
  shouldFilter,
  filter,
  defaultValue,
  value,
  onValueChange,
  loop = true,
  vimBindings,
  className,
  commandClassName,
  children,
}: CommandDialogProps) {
  return (
    <BaseDialog.Root
      open={open}
      defaultOpen={defaultOpen}
      onOpenChange={(nextOpen) => onOpenChange?.(nextOpen)}
    >
      <BaseDialog.Portal>
        <BaseDialog.Backdrop
          data-slot="command-dialog-backdrop"
          className={cn(DIALOG_BACKDROP_CLASS, "data-closed:pointer-events-none")}
        />
        <BaseDialog.Viewport
          data-slot="command-dialog-viewport"
          className="fixed inset-0 z-50 flex flex-col items-center px-4 pt-[max(--spacing(4),14vh)] pb-4"
        >
          <BaseDialog.Popup
            data-slot="command-dialog-popup"
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault()
                onOpenChange?.(false)
              }
            }}
            className={cn(
              "dialog-glass relative flex max-h-[min(--spacing(105),calc(100dvh-2*max(--spacing(4),14vh)))] w-full max-w-168 flex-col overflow-hidden rounded-xl border text-primary outline-none focus:outline-none [-webkit-app-region:no-drag] transition-[scale,opacity] duration-fast ease-out data-starting-style:opacity-0 data-starting-style:scale-98 data-ending-style:opacity-0 data-ending-style:scale-98",
              className,
            )}
          >
            <BaseDialog.Title className="sr-only">{title}</BaseDialog.Title>
            <BaseDialog.Description className="sr-only">{description}</BaseDialog.Description>
            <Command
              label={label ?? title}
              shouldFilter={shouldFilter}
              filter={filter}
              defaultValue={defaultValue}
              value={value}
              onValueChange={onValueChange}
              loop={loop}
              vimBindings={vimBindings}
              className={commandClassName}
            >
              {children}
            </Command>
          </BaseDialog.Popup>
        </BaseDialog.Viewport>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  )
}

export interface CommandInputProps extends ComponentProps<typeof CmdkCommand.Input> {
  icon?: ReactNode
  badge?: ReactNode
  wrapperClassName?: string
}

export function CommandInput({
  icon,
  badge,
  className,
  wrapperClassName,
  ...props
}: CommandInputProps) {
  return (
    <div
      data-slot="command-input-wrapper"
      className={cn("flex flex-none items-center border-b border-subtle px-4 pt-1 pb-0.5", wrapperClassName)}
    >
      <span
        aria-hidden="true"
        className="pointer-events-none me-2.5 flex shrink-0 items-center text-secondary [&_svg:not([class*='size-'])]:size-4"
      >
        {icon ?? <Search className="size-4" />}
      </span>
      {badge && <span className="me-2 flex shrink-0 items-center">{badge}</span>}
      <CmdkCommand.Input
        data-slot="command-input"
        className={cn(
          "h-11 w-full min-w-0 flex-1 bg-transparent text-base text-primary outline-none placeholder:text-muted pointer-fine:text-body disabled:pointer-events-none disabled:opacity-disabled",
          className,
        )}
        {...props}
      />
    </div>
  )
}

export type CommandListProps = ComponentProps<typeof CmdkCommand.List>

export function CommandList({ className, ...props }: CommandListProps) {
  return (
    <CmdkCommand.List
      data-slot="command-list"
      className={cn(
        "max-h-[min(24rem,60vh)] flex-1 overflow-x-hidden overflow-y-auto p-2 tk-scroll scroll-py-2",
        className,
      )}
      {...props}
    />
  )
}

export type CommandEmptyProps = ComponentProps<typeof CmdkCommand.Empty>

export function CommandEmpty({ className, ...props }: CommandEmptyProps) {
  return (
    <CmdkCommand.Empty
      data-slot="command-empty"
      className={cn("py-10 text-center text-body text-secondary", className)}
      {...props}
    />
  )
}

export type CommandGroupProps = ComponentProps<typeof CmdkCommand.Group>

export function CommandGroup({ className, ...props }: CommandGroupProps) {
  return (
    <CmdkCommand.Group
      data-slot="command-group"
      className={cn(
        "overflow-hidden text-primary [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-footnote [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted",
        className,
      )}
      {...props}
    />
  )
}

export type CommandItemProps = ComponentProps<typeof CmdkCommand.Item>

export function CommandItem({ className, ...props }: CommandItemProps) {
  return (
    <CmdkCommand.Item
      data-slot="command-item"
      className={cn(
        "relative flex min-h-10 cursor-pointer select-none items-center gap-2 rounded-md px-2.5 py-2 text-base font-control text-primary outline-none pointer-fine:text-body data-[selected=true]:bg-selected data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-disabled [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-secondary",
        className,
      )}
      {...props}
    />
  )
}

export interface CommandShortcutProps extends HTMLAttributes<HTMLElement> {
  keys?: string
}

export function CommandShortcut({ keys, className, children, ...props }: CommandShortcutProps) {
  return (
    <kbd
      data-slot="command-shortcut"
      className={cn(
        "ms-auto shrink-0 font-sans text-caption font-medium text-secondary pointer-coarse:hidden",
        className,
      )}
      {...props}
    >
      {children ?? (keys ? formatCommandShortcut(keys) : null)}
    </kbd>
  )
}

export type CommandSeparatorProps = ComponentProps<typeof CmdkCommand.Separator>

export function CommandSeparator({ className, ...props }: CommandSeparatorProps) {
  return (
    <CmdkCommand.Separator
      data-slot="command-separator"
      className={cn("mx-2 my-1 h-[0.5px] bg-line", className)}
      {...props}
    />
  )
}
