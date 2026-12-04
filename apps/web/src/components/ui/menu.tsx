import { omit, Show, untrack, type ComponentProps } from "solid-js"
import type { JSX } from "@solidjs/web"
import * as M from "@ui-sdk/solid/menu"
import { buttonVariants } from "./button"
import { Icon } from "./icon"
import { cn } from "~/lib/utils"
import { trackLayer } from "~/lib/layers"

/**
 * Menus, t3code's (t3code:apps/web/src/components/ui/menu.tsx @f0a25747) on ui-sdk Menu, which owns focus, typeahead,
 * submenus and dismissal. Each part keeps t3code's classes; ui-sdk names the parts' data-slot itself (menu-content, menu-item, menu-trigger…), and the
 * elements drawn here keep t3code's (menu-item-label, menu-shortcut, menu-item-detail). ui-sdk puts the popup itself in the top
 * layer, so t3code's positioner (z-[130]) has no element of its own; the popup carries t3code's popup classes and
 * wraps its items in t3code's scrolling viewport div. It renders into the body, as t3code's portal does, so it inherits
 * the page's type and not the trigger's.
 */
type Cls<S> = JSX.ClassValue | ((state: S) => JSX.ClassValue)
const withClass = <S,>(base: string, extra: Cls<S> | undefined) => (typeof extra === "function" ? (state: S) => cn(base, extra(state) as string) : cn(base, extra as string))

/** t3code's MenuPopup classes, for a popup ui-sdk Menu doesn't draw (the composer's suggestion list). */
export const menuPopupClass =
  "bg-conversationCardBg border border-bgBorder relative flex origin-(--transform-origin) transition-[scale,opacity,filter] data-ending-style:scale-98 data-starting-style:scale-98 data-ending-style:opacity-0 data-starting-style:opacity-0 data-ending-style:blur-reveal data-starting-style:blur-reveal duration-(--speed-spring) ease-spring data-ending-style:duration-(--menu-duration) data-ending-style:ease-in-out-quad rounded-8 shadow-medium outline-none focus:outline-none  [-webkit-app-region:no-drag] max-w-[calc(100vw-2rem)]"
/** t3code's MenuPopup viewport: the scrolling box inside the popup. */
export const menuViewportClass = "max-h-(--available-height) w-full overflow-y-auto p-1"
/** t3code's MenuItem classes. */
export const menuItemClass =
  "[&>svg]:-mx-0.5 flex min-h-8 cursor-pointer select-none items-center gap-2 rounded-4 px-2 py-1 text-regular text-labelBase outline-none transition-colors hover:bg-bgFocus hover:text-labelTitle hover:[&>svg:not([class*='text-'])]:text-current data-disabled:pointer-events-none data-disabled:cursor-not-allowed data-highlighted:bg-bgFocus data-inset:ps-8 data-highlighted:text-labelTitle data-highlighted:[&>svg:not([class*='text-'])]:text-current data-[variant=destructive]:text-redText data-[variant=destructive]:hover:bg-redTint data-[variant=destructive]:hover:text-redText data-[variant=destructive]:data-highlighted:bg-redTint data-[variant=destructive]:data-highlighted:text-redText data-disabled:opacity-64 sm:min-h-7 sm:text-small [&>svg:not([class*='opacity-'])]:opacity-80 [&>svg:not([class*='size-'])]:size-4.5 sm:[&>svg:not([class*='size-'])]:size-4 [&>svg:not([class*='text-'])]:text-labelMuted data-[variant=destructive]:[&>svg:not([class*='text-'])]:text-current [&>svg]:pointer-events-none [&>svg]:shrink-0"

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
          props.variant === "ghost" && buttonVariants({ variant: "ghost", size: "compact", className: "h-auto min-h-7 w-full sm:text-mini" }),
          props.density === "touch" && "min-h-10 sm:min-h-10",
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
          "grid min-h-8 in-data-[side=none]:min-w-[calc(var(--anchor-width)+1.25rem)] cursor-pointer items-center gap-2 rounded-4 py-1 ps-2 text-regular text-labelBase outline-none transition-colors hover:bg-bgFocus hover:text-labelTitle data-disabled:pointer-events-none data-disabled:cursor-not-allowed data-highlighted:bg-bgFocus data-highlighted:text-labelTitle data-disabled:opacity-64 sm:min-h-7 sm:text-small [&_svg:not([class*='size-'])]:size-4.5 sm:[&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none [&_svg]:shrink-0",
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
        "[&_svg]:-mx-0.5 flex min-h-8 in-data-[side=none]:min-w-[calc(var(--anchor-width)+1.25rem)] cursor-pointer items-center rounded-4 px-2 py-1 text-regular text-labelBase outline-none transition-colors data-checked:bg-bgBaseHover hover:bg-bgFocus hover:text-labelTitle data-disabled:pointer-events-none data-disabled:cursor-not-allowed data-highlighted:bg-bgFocus data-highlighted:text-labelTitle data-disabled:opacity-64 sm:min-h-7 sm:text-small [&_svg:not([class*='size-'])]:size-4.5 sm:[&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none [&_svg]:shrink-0",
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
      class={withClass("px-2 py-1.5 font-medium text-labelMuted text-mini data-inset:ps-9 sm:data-inset:ps-8", props.class)}
    />
  )
}

export function MenuSeparator(props: ComponentProps<typeof M.MenuSeparator>) {
  return <M.MenuSeparator {...omit(props, "class")} class={withClass("mx-2 my-1 h-px bg-bgBorder", props.class)} />
}

/** t3code's MenuShortcut: a key chord at the row's end. */
export function MenuShortcut(props: JSX.HTMLAttributes<HTMLElement> & { class?: string }) {
  return <kbd data-slot="menu-shortcut" {...props} class={cn("ms-auto font-medium font-regular text-labelMuted text-mini", props.class)} />
}

/** t3code's MenuItemDetail: a trailing value on a row, read as text at the row's size. */
export function MenuItemDetail(props: JSX.HTMLAttributes<HTMLSpanElement> & { class?: string }) {
  return <span data-slot="menu-item-detail" {...props} class={cn("ms-auto shrink-0 ps-4 text-labelMuted tabular-nums", props.class)} />
}

export function MenuSubTrigger(props: ComponentProps<typeof M.MenuSubTrigger> & { inset?: boolean; density?: "default" | "touch" }) {
  return (
    <M.MenuSubTrigger
      data-density={props.density ?? "default"}
      data-inset={props.inset ? "" : undefined}
      {...omit(props, "class", "children", "inset", "density")}
      class={withClass(
        cn(
          "[&>svg:not(:last-child)]:-mx-0.5 flex min-h-8 cursor-pointer items-center gap-2 rounded-4 px-2 py-1 text-regular text-labelBase outline-none transition-colors hover:bg-bgFocus hover:text-labelTitle hover:[&_svg:not([class*='text-'])]:text-current data-disabled:cursor-not-allowed data-disabled:pointer-events-none data-highlighted:bg-bgFocus data-popup-open:bg-bgFocus data-inset:ps-8 data-highlighted:text-labelTitle data-highlighted:[&_svg:not([class*='text-'])]:text-current data-popup-open:text-labelTitle data-popup-open:[&_svg:not([class*='text-'])]:text-current data-disabled:opacity-64 sm:min-h-7 sm:text-small [&_svg:not([class*='size-'])]:size-4.5 sm:[&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-labelMuted [&>svg:not(:last-child):not([class*='opacity-'])]:opacity-80 [&_svg]:pointer-events-none [&>svg]:shrink-0",
          props.density === "touch" && "min-h-10 sm:min-h-10",
        ),
        props.class,
      )}
    >
      {props.children as JSX.Element}
      <Icon name="caret-right" class="-me-0.5 ms-auto opacity-80" />
    </M.MenuSubTrigger>
  )
}
