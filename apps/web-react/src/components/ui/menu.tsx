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
  "relative flex min-w-[min(10rem,calc(100vw-2rem))] max-w-[min(320px,calc(100vw-2rem))] origin-(--transform-origin) flex-col rounded-lg border-[0.5px] border-line bg-overlay text-footnote font-normal text-primary shadow-overlay outline-none select-none [-webkit-app-region:no-drag] transition-[opacity,transform] duration-fast ease-out data-starting-style:opacity-0 data-starting-style:scale-95 data-ending-style:opacity-0 data-ending-style:scale-95"

export const menuViewportClass =
  "max-h-(--available-height) w-full overflow-x-hidden overflow-y-auto rounded-[inherit] p-1 tk-scroll"

export const menuItemClass =
  "flex min-h-7 pointer-coarse:min-h-9 w-full cursor-pointer select-none items-center gap-2 rounded-md px-2 py-1 text-footnote font-control text-primary outline-none data-highlighted:bg-hover data-popup-open:bg-hover data-selected:bg-selected data-disabled:pointer-events-none data-disabled:opacity-disabled data-[variant=danger]:text-danger data-[variant=destructive]:text-danger data-inset:ps-8 [&>svg]:pointer-events-none [&>svg]:shrink-0 [&>svg:not([class*='size-'])]:size-3.5"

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
      className={cn("mx-1 my-1 h-[0.5px] bg-line", className)}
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
        "px-2 py-1 text-caption font-medium text-muted data-inset:ps-8",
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
        "ms-auto inline-flex shrink-0 items-baseline gap-[0.15em] font-sans text-caption text-muted pointer-coarse:hidden",
        className,
      )}
      {...props}
    />
  )
}
