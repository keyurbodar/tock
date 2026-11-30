import type { ComponentProps } from "solid-js"
import * as M from "@ui-sdk/solid/menu"

/**
 * Menus, t3code's (t3code:apps/web/src/components/ui/menu.tsx @f0a25747): the dropdown glass popup with its 4px viewport,
 * min-h-7 rows that highlight on accent, muted icons, hairline separators. ui-sdk Menu owns focus, typeahead, submenus
 * and dismissal; ui-sdk draws one popup element, so t3code's popup and viewport classes sit on it together.
 */
type Cls<S> = string | ((state: S) => string | undefined) | undefined
const cx = <S,>(base: string, extra: Cls<S>) => (typeof extra === "function" ? (state: S) => base + " " + (extra(state) ?? "") : base + (extra ? " " + extra : ""))

export const popup =
  "z-(--z-popover) dropdown-glass relative flex flex-col origin-(--transform-origin) rounded-lg shadow-[0_16px_40px_-18px_rgb(0_0_0/55%)] outline-none focus:outline-none dark:shadow-[0_18px_44px_-18px_rgb(0_0_0/80%)] max-w-[calc(100vw-2rem)] min-w-[min(10rem,calc(100vw-2rem))] max-h-(--available-height) overflow-y-auto p-1"
export const row =
  "[&>svg]:-mx-0.5 flex min-h-8 cursor-pointer select-none items-center gap-2 rounded-sm px-2 py-1 text-base text-foreground outline-none data-disabled:pointer-events-none data-disabled:cursor-not-allowed data-highlighted:bg-accent data-inset:ps-8 data-[variant=destructive]:text-destructive-foreground data-highlighted:text-accent-foreground data-disabled:opacity-64 sm:min-h-7 sm:text-sm [&>svg:not([class*='opacity-'])]:opacity-80 [&>svg:not([class*='size-'])]:size-4.5 sm:[&>svg:not([class*='size-'])]:size-4 [&>svg:not([class*='text-'])]:text-muted-foreground data-[variant=destructive]:[&>svg:not([class*='text-'])]:text-current [&>svg]:pointer-events-none [&>svg]:shrink-0 data-open:bg-accent data-open:text-accent-foreground"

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
  return <M.MenuRadioItem {...props} class={cx(row + " data-checked:bg-foreground/[0.08]", props.class as Cls<never>) as never} />
}
export function MenuSubTrigger(props: ComponentProps<typeof M.MenuSubTrigger>) {
  return <M.MenuSubTrigger {...props} class={cx(row + " data-popup-open:bg-accent data-popup-open:text-accent-foreground", props.class as Cls<never>) as never} />
}
export function MenuItemIcon(props: ComponentProps<typeof M.MenuItemIcon>) {
  return <M.MenuItemIcon {...props} class={cx("-mx-0.5 flex size-4.5 shrink-0 items-center justify-center text-muted-foreground opacity-80 sm:size-4", props.class as Cls<never>) as never} />
}
export function MenuItemIndicator(props: ComponentProps<typeof M.MenuItemIndicator>) {
  return <M.MenuItemIndicator {...props} class={cx("ms-auto flex shrink-0 items-center", props.class as Cls<never>) as never} />
}
export function MenuSeparator(props: ComponentProps<typeof M.MenuSeparator>) {
  return <M.MenuSeparator {...props} class={cx("mx-2 my-1 h-px bg-border", props.class as Cls<never>) as never} />
}
export function MenuGroupLabel(props: ComponentProps<typeof M.MenuGroupLabel>) {
  return <M.MenuGroupLabel {...props} class={cx("px-2 py-1.5 font-medium text-muted-foreground text-xs", props.class as Cls<never>) as never} />
}
export function MenuShortcut(props: ComponentProps<typeof M.MenuShortcut>) {
  return <M.MenuShortcut {...props} class={cx("ms-auto font-medium font-sans text-secondary-label text-xs tracking-widest", props.class as Cls<never>) as never} />
}
