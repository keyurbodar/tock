import type { ComponentProps } from "solid-js"
import * as M from "@ui-sdk/solid/menu"

/**
 * Menus, Capy's (CDS Overlays · Menus, Live menus): the popover ground at radius 8 with a 4px inset, 28px rows that
 * highlight on the popover-hover ground, 16px muted icons, hairline separators; opening scales from the trigger at
 * Capy's measured move timing. ui-sdk Menu owns focus, typeahead, submenus and dismissal.
 */
type Cls<S> = string | ((state: S) => string | undefined) | undefined
const cx = <S,>(base: string, extra: Cls<S>) => (typeof extra === "function" ? (state: S) => base + " " + (extra(state) ?? "") : base + (extra ? " " + extra : ""))

export const popup =
  "z-(--z-popover) min-w-44 max-h-(--available-height) overflow-y-auto rounded-lg bg-popover p-1 text-sm text-foreground shadow-sheet outline-none origin-(--transform-origin) transition-[opacity,scale] duration-(--duration-move) ease-out-quint data-starting-style:scale-96 data-starting-style:opacity-0 data-ending-style:scale-96 data-ending-style:opacity-0 motion-reduce:transition-none"
export const row =
  "flex h-menu-row min-w-0 cursor-default items-center gap-2 rounded-md px-2 text-sm text-foreground outline-none select-none data-highlighted:bg-popover-hover data-disabled:opacity-50 data-open:bg-popover-hover"

export const { Menu, MenuTrigger, MenuContextTrigger, MenuSub, MenuGroup, MenuRadioGroup, MenuItems, createMenuController } = M

export function MenuContent<P = unknown>(props: ComponentProps<typeof M.MenuContent<P>>) {
  return <M.MenuContent<P> sideOffset={4} {...props} class={cx(popup, props.class as Cls<never>) as never} />
}
export function MenuSubContent<P = unknown>(props: ComponentProps<typeof M.MenuContent<P>>) {
  return <M.MenuSubContent<P> {...props} class={cx(popup, props.class as Cls<never>) as never} />
}
export function MenuItem(props: ComponentProps<typeof M.MenuItem>) {
  return <M.MenuItem {...props} class={cx(row, props.class as Cls<never>) as never} />
}
export function MenuCheckboxItem(props: ComponentProps<typeof M.MenuCheckboxItem>) {
  return <M.MenuCheckboxItem {...props} class={cx(row, props.class as Cls<never>) as never} />
}
export function MenuRadioItem(props: ComponentProps<typeof M.MenuRadioItem>) {
  return <M.MenuRadioItem {...props} class={cx(row, props.class as Cls<never>) as never} />
}
export function MenuSubTrigger(props: ComponentProps<typeof M.MenuSubTrigger>) {
  return <M.MenuSubTrigger {...props} class={cx(row, props.class as Cls<never>) as never} />
}
export function MenuItemIcon(props: ComponentProps<typeof M.MenuItemIcon>) {
  return <M.MenuItemIcon {...props} class={cx("flex size-icon-base flex-none items-center justify-center text-muted-foreground-1", props.class as Cls<never>) as never} />
}
export function MenuItemIndicator(props: ComponentProps<typeof M.MenuItemIndicator>) {
  return <M.MenuItemIndicator {...props} class={cx("ml-auto flex flex-none items-center text-muted-foreground-1", props.class as Cls<never>) as never} />
}
export function MenuSeparator(props: ComponentProps<typeof M.MenuSeparator>) {
  return <M.MenuSeparator {...props} class={cx("mx-1 my-1 h-px bg-border-1", props.class as Cls<never>) as never} />
}
export function MenuGroupLabel(props: ComponentProps<typeof M.MenuGroupLabel>) {
  return <M.MenuGroupLabel {...props} class={cx("flex h-control-xs items-center px-2 text-xs text-muted-foreground-2", props.class as Cls<never>) as never} />
}
export function MenuShortcut(props: ComponentProps<typeof M.MenuShortcut>) {
  return <M.MenuShortcut {...props} class={cx("ml-auto pl-4 text-xs text-muted-foreground-2", props.class as Cls<never>) as never} />
}
