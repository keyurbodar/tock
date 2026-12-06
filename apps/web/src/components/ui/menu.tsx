import { omit, Show, untrack, type ComponentProps } from "solid-js"
import type { JSX } from "@solidjs/web"
import * as M from "@ui-sdk/solid/menu"
import { Icon } from "./icon"
import { cn } from "~/lib/utils"
import { trackLayer } from "~/lib/layers"

/**
 * Menus on ui-sdk Menu, which owns focus, typeahead, submenus and dismissal, drawn as Duet's Menu (data-cds="Menu"):
 * the popover surface with the panel ring and shadow, a 6px scroller inset, control-height rows at the control weight
 * that take the selected fill when highlighted, muted footnote labels and shortcuts, and a muted line between groups.
 * ui-sdk puts the popup in the top layer and renders it into the body, so it inherits the page's type, not the trigger's.
 */
type Cls<S> = JSX.ClassValue | ((state: S) => JSX.ClassValue)
const withClass = <S,>(base: string, extra: Cls<S> | undefined) => (typeof extra === "function" ? (state: S) => cn(base, extra(state) as string) : cn(base, extra as string))

/** Duet's Menu popup (data-cds="Menu"): the popover surface, the panel ring and shadow, a radius 6px over the control's. */
export const menuPopupClass =
  "relative flex min-w-[128px] max-w-[min(320px,calc(100vw-2rem))] origin-(--transform-origin) flex-col rounded-[calc(var(--cds-radius)+var(--spacing)*1.5)] bg-surface-popover text-body font-normal text-primary shadow-panel outline-none select-none [-webkit-app-region:no-drag] focus:outline-none"
/** Duet's menu scroller: 6px in from the popup's edge. */
export const menuViewportClass = "max-h-(--available-height) w-full overflow-x-hidden overflow-y-auto rounded-[inherit] p-1.5"
/** Duet's menu row: control height, 10px in, body text at the control weight, the selected fill when highlighted. */
export const menuItemClass =
  "flex w-full cursor-pointer select-none items-center gap-xs rounded px-2.5 py-[calc((var(--cds-h-control)-var(--cds-leading-body))/2)] text-body font-control text-primary outline-none data-highlighted:bg-fill-ghost-selected data-popup-open:bg-fill-ghost-selected data-disabled:pointer-events-none data-disabled:opacity-disabled data-[variant=destructive]:text-danger data-inset:ps-9 [&>svg]:pointer-events-none [&>svg]:mx-0.5 [&>svg]:shrink-0 [&>svg:not([class*='size-'])]:size-4"

export const { MenuTrigger, MenuContextTrigger, MenuSub, MenuGroup, MenuRadioGroup, MenuItems, createMenuController } = M

type MenuProps = ComponentProps<typeof M.Menu>
/** ui-sdk Menu, reporting its open state to the layers signal (~/lib/layers), which can close it through its controller. */
export function Menu(props: MenuProps) {
  const controller = untrack(() => props.controller) ?? M.createMenuController()
  const layer = trackLayer(() => void controller.close())
  return <M.Menu {...props} controller={controller} onOpenChange={(...args: Parameters<NonNullable<MenuProps["onOpenChange"]>>) => (layer(args[0]), props.onOpenChange?.(...args))} />
}

type PopupProps<P> = ComponentProps<typeof M.MenuContent<P>> & { width?: "default" | "content" }

/** t3code's MenuPopup: bottom, centred, 4px out; the popup holds t3code's viewport div around the items. */
export function MenuContent<P = unknown>(props: PopupProps<P>) {
  return (
    <M.MenuContent<P>
      container={document.body}
      side="bottom"
      align="center"
      sideOffset={4}
      {...omit(props, "class", "children", "width")}
      class={withClass(cn(menuPopupClass, "z-[130]", props.width === "content" ? "w-max min-w-0" : "min-w-[min(10rem,calc(100vw-2rem))]"), props.class)}
    >
      {(state) => <div class={menuViewportClass}>{typeof props.children === "function" ? (props.children as (s: typeof state) => JSX.Element)(state) : props.children}</div>}
    </M.MenuContent>
  )
}
export { MenuContent as MenuPopup }

/** t3code's MenuSubPopup: at the inline end, flush, aligned to the trigger's start 5px up. */
export function MenuSubContent<P = unknown>(props: PopupProps<P>) {
  return (
    <M.MenuSubContent<P>
      side="end"
      align="start"
      sideOffset={0}
      alignOffset={props.align === "center" ? undefined : -5}
      {...omit(props, "class", "children", "width")}
      class={withClass(cn(menuPopupClass, "z-[130]", props.width === "content" ? "w-max min-w-0" : "min-w-[min(10rem,calc(100vw-2rem))]"), props.class)}
    >
      {(state) => <div class={menuViewportClass}>{typeof props.children === "function" ? (props.children as (s: typeof state) => JSX.Element)(state) : props.children}</div>}
    </M.MenuSubContent>
  )
}
export { MenuSubContent as MenuSubPopup }

export function MenuItem(props: ComponentProps<typeof M.MenuItem> & { inset?: boolean; density?: "default" | "touch"; variant?: "default" | "destructive" | "ghost" }) {
  return (
    <M.MenuItem
      data-density={props.density ?? "default"}
      data-inset={props.inset ? "" : undefined}
      data-variant={props.variant ?? "default"}
      {...omit(props, "class", "inset", "density", "variant")}
      class={withClass(
        cn(
          menuItemClass,
          props.density === "touch" && "min-h-10",
        ),
        props.class,
      )}
    />
  )
}

export function MenuItemLabel(props: JSX.HTMLAttributes<HTMLSpanElement> & { class?: string }) {
  return <span data-slot="menu-item-label" {...props} class={cn("min-w-0 truncate in-data-[density=touch]:[text-box:trim-both_cap_alphabetic] supports-[text-box:trim-both_cap_alphabetic]:in-data-[density=touch]:py-[0.5em]", props.class)} />
}

/** t3code's checkbox row: a 1rem check column, then the label. */
export function MenuCheckboxItem(props: ComponentProps<typeof M.MenuCheckboxItem> & { variant?: "default" | "icon" }) {
  return (
    <M.MenuCheckboxItem
      {...omit(props, "class", "children", "variant")}
      class={withClass(
        cn(
          "grid in-data-[side=none]:min-w-[calc(var(--anchor-width)+1.25rem)] cursor-pointer select-none items-center gap-xs rounded px-2.5 py-[calc((var(--cds-h-control)-var(--cds-leading-body))/2)] text-body font-control text-primary outline-none data-highlighted:bg-fill-ghost-selected data-popup-open:bg-fill-ghost-selected data-disabled:pointer-events-none data-disabled:opacity-disabled data-[variant=destructive]:text-danger data-inset:ps-9 [&>svg]:pointer-events-none [&>svg]:mx-0.5 [&>svg]:shrink-0 [&>svg:not([class*='size-'])]:size-4",
          "grid-cols-[1rem_minmax(0,1fr)] pe-4",
          props.variant === "icon" && "grid-cols-[0.625rem_minmax(0,1fr)]",
        ),
        props.class,
      )}
    >
      <M.MenuItemIndicator class={cn("col-start-1", props.variant === "icon" && "-mx-0.5")}>
        <svg class={props.variant === "icon" ? "size-3.5" : undefined} fill="none" height="24" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.75" viewBox="0 0 24 24" width="24" xmlns="http://www.w3.org/2000/svg">
          <path d="M5.252 12.7 10.2 18.63 18.748 5.37" />
        </svg>
      </M.MenuItemIndicator>
      <span class="col-start-2">{props.children as JSX.Element}</span>
    </M.MenuCheckboxItem>
  )
}

export function MenuRadioItem(props: ComponentProps<typeof M.MenuRadioItem>) {
  return (
    <M.MenuRadioItem
      {...omit(props, "class", "children")}
      class={withClass(
        "in-data-[side=none]:min-w-[calc(var(--anchor-width)+1.25rem)] flex w-full cursor-pointer select-none items-center gap-xs rounded px-2.5 py-[calc((var(--cds-h-control)-var(--cds-leading-body))/2)] text-body font-control text-primary outline-none data-highlighted:bg-fill-ghost-selected data-popup-open:bg-fill-ghost-selected data-disabled:pointer-events-none data-disabled:opacity-disabled data-[variant=destructive]:text-danger data-inset:ps-9 [&>svg]:pointer-events-none [&>svg]:mx-0.5 [&>svg]:shrink-0 [&>svg:not([class*='size-'])]:size-4 data-checked:bg-fill-ghost-hover",
        props.class,
      )}
    >
      <span class="min-w-0 flex-1">{props.children as JSX.Element}</span>
    </M.MenuRadioItem>
  )
}

export function MenuRadioItemIndicator(props: { class?: string; children?: JSX.Element }) {
  return (
    <M.MenuItemIndicator aria-hidden="true" class={cn("flex shrink-0", props.class)}>
      <Show when={props.children} fallback={<Icon name="check" class="size-3.5" />}>
        {props.children}
      </Show>
    </M.MenuItemIndicator>
  )
}

export function MenuGroupLabel(props: ComponentProps<typeof M.MenuGroupLabel> & { inset?: boolean }) {
  return (
    <M.MenuGroupLabel
      data-inset={props.inset ? "" : undefined}
      {...omit(props, "class", "inset")}
      class={withClass("px-2.5 py-1 text-footnote font-medium text-muted data-inset:ps-9", props.class)}
    />
  )
}

export function MenuSeparator(props: ComponentProps<typeof M.MenuSeparator>) {
  return <M.MenuSeparator {...omit(props, "class")} class={withClass("mx-2.5 my-1 h-px bg-[color:var(--cds-border-line-muted)]", props.class)} />
}

/** t3code's MenuShortcut: a key chord at the row's end. */
export function MenuShortcut(props: JSX.HTMLAttributes<HTMLElement> & { class?: string }) {
  return <kbd data-slot="menu-shortcut" {...props} class={cn("ms-auto inline-flex shrink-0 items-baseline gap-[0.15em] font-sans text-footnote text-muted pointer-coarse:hidden", props.class)} />
}

/** t3code's MenuItemDetail: a trailing value on a row, read as text at the row's size. */
export function MenuItemDetail(props: JSX.HTMLAttributes<HTMLSpanElement> & { class?: string }) {
  return <span data-slot="menu-item-detail" {...props} class={cn("ms-auto shrink-0 ps-4 text-secondary tabular-nums", props.class)} />
}

export function MenuSubTrigger(props: ComponentProps<typeof M.MenuSubTrigger> & { inset?: boolean; density?: "default" | "touch" }) {
  return (
    <M.MenuSubTrigger
      data-density={props.density ?? "default"}
      data-inset={props.inset ? "" : undefined}
      {...omit(props, "class", "children", "inset", "density")}
      class={withClass(
        cn(
          "flex w-full cursor-pointer select-none items-center gap-xs rounded px-2.5 py-[calc((var(--cds-h-control)-var(--cds-leading-body))/2)] text-body font-control text-primary outline-none data-highlighted:bg-fill-ghost-selected data-popup-open:bg-fill-ghost-selected data-disabled:pointer-events-none data-disabled:opacity-disabled data-[variant=destructive]:text-danger data-inset:ps-9 [&>svg]:pointer-events-none [&>svg]:mx-0.5 [&>svg]:shrink-0 [&>svg:not([class*='size-'])]:size-4",
          props.density === "touch" && "min-h-10 sm:min-h-10",
        ),
        props.class,
      )}
    >
      {props.children as JSX.Element}
      <Icon name="caret-right" class="ms-auto size-3.5 text-muted" />
    </M.MenuSubTrigger>
  )
}
