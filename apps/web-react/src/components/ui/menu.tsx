import type { ComponentProps, HTMLAttributes, ReactNode } from "react"
import { Menu as BaseMenu } from "@base-ui/react/menu"
import { cn } from "~/lib/utils"

export const Menu = BaseMenu.Root
export type MenuProps = ComponentProps<typeof BaseMenu.Root>

export const MenuTrigger = BaseMenu.Trigger
export type MenuTriggerProps = ComponentProps<typeof BaseMenu.Trigger>

export const MenuGroup = BaseMenu.Group
export type MenuGroupProps = ComponentProps<typeof BaseMenu.Group>

export const MenuSubmenu = BaseMenu.SubmenuRoot
export const MenuSubmenuTrigger = BaseMenu.SubmenuTrigger
export const MenuRadioGroup = BaseMenu.RadioGroup
export const MenuRadioItem = BaseMenu.RadioItem
export const MenuCheckboxItem = BaseMenu.CheckboxItem

export const menuPopupClass =
  "glass-menu relative flex min-w-[min(10rem,calc(100vw-2rem))] max-w-[min(320px,calc(100vw-2rem))] origin-(--transform-origin) flex-col text-body font-normal text-primary outline-none select-none [-webkit-app-region:no-drag] transition-[opacity,transform] duration-fast ease-out data-starting-style:opacity-0 data-starting-style:scale-95 data-ending-style:opacity-0 data-ending-style:scale-95"

export const menuViewportClass =
  "max-h-(--available-height) w-full overflow-x-hidden overflow-y-auto rounded-[inherit] p-1.5 tk-scroll"

export const menuItemClass =
  "flex w-full cursor-pointer select-none items-center gap-xs rounded px-2.5 py-[calc((var(--cds-h-control)-var(--cds-leading-body))/2)] text-body font-control text-primary outline-none data-highlighted:bg-fill-ghost-selected data-popup-open:bg-fill-ghost-selected data-disabled:pointer-events-none data-disabled:opacity-disabled data-[variant=danger]:text-danger data-[variant=destructive]:text-danger data-inset:ps-9 [&>svg]:pointer-events-none [&>svg]:mx-0.5 [&>svg]:shrink-0 [&>svg:not([class*='size-'])]:size-4"

export interface MenuContentProps
  extends Omit<ComponentProps<typeof BaseMenu.Popup>, "className" | "children"> {
  side?: ComponentProps<typeof BaseMenu.Positioner>["side"]
  align?: ComponentProps<typeof BaseMenu.Positioner>["align"]
  sideOffset?: number
  alignOffset?: number
  width?: "default" | "content"
  className?: string
  viewportClassName?: string
  positionerClassName?: string
  children?: ReactNode
}

export function MenuContent({
  side = "bottom",
  align = "start",
  sideOffset = 4,
  alignOffset = 0,
  width = "default",
  className,
  viewportClassName,
  positionerClassName,
  children,
  ...props
}: MenuContentProps) {
  return (
    <BaseMenu.Portal>
      <BaseMenu.Positioner
        side={side}
        align={align}
        sideOffset={sideOffset}
        alignOffset={alignOffset}
        className={cn("z-[130] outline-none", positionerClassName)}
      >
        <BaseMenu.Popup
          data-slot="menu-content"
          className={cn(
            menuPopupClass,
            width === "content" && "w-max min-w-0",
            className,
          )}
          {...props}
        >
          <div data-slot="menu-viewport" className={cn(menuViewportClass, viewportClassName)}>
            {children}
          </div>
        </BaseMenu.Popup>
      </BaseMenu.Positioner>
    </BaseMenu.Portal>
  )
}

export { MenuContent as MenuPopup }

export interface MenuItemProps extends Omit<ComponentProps<typeof BaseMenu.Item>, "className"> {
  inset?: boolean
  variant?: "default" | "danger" | "destructive"
  density?: "default" | "touch"
  className?: string
}

export function MenuItem({
  inset,
  variant = "default",
  density = "default",
  className,
  ...props
}: MenuItemProps) {
  return (
    <BaseMenu.Item
      data-slot="menu-item"
      data-inset={inset ? "" : undefined}
      data-variant={variant}
      data-density={density}
      className={cn(menuItemClass, density === "touch" && "min-h-10", className)}
      {...props}
    />
  )
}

export type MenuSeparatorProps = Omit<ComponentProps<typeof BaseMenu.Separator>, "className"> & {
  className?: string
}

export function MenuSeparator({ className, ...props }: MenuSeparatorProps) {
  return (
    <BaseMenu.Separator
      data-slot="menu-separator"
      className={cn("mx-2.5 my-1 h-px bg-[var(--cds-border-line-muted)]", className)}
      {...props}
    />
  )
}

export interface MenuGroupLabelProps
  extends Omit<ComponentProps<typeof BaseMenu.GroupLabel>, "className"> {
  inset?: boolean
  className?: string
}

export function MenuGroupLabel({ inset, className, ...props }: MenuGroupLabelProps) {
  return (
    <BaseMenu.GroupLabel
      data-slot="menu-group-label"
      data-inset={inset ? "" : undefined}
      className={cn(
        "px-2.5 py-1 text-footnote font-medium text-muted data-inset:ps-9",
        className,
      )}
      {...props}
    />
  )
}

export function MenuShortcut({ className, ...props }: HTMLAttributes<HTMLElement>) {
  return (
    <kbd
      data-slot="menu-shortcut"
      className={cn(
        "ms-auto inline-flex shrink-0 items-baseline gap-[0.15em] font-sans text-footnote text-muted pointer-coarse:hidden",
        className,
      )}
      {...props}
    />
  )
}
