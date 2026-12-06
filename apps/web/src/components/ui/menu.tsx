import { omit, type ComponentProps } from "solid-js"
import type { JSX } from "@solidjs/web"
import * as M from "@ui-sdk/solid/menu"
import { cn } from "~/lib/utils"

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
  "flex w-full cursor-pointer select-none items-center gap-xs rounded px-2.5 py-[calc((var(--cds-h-control)-var(--cds-leading-body))/2)] text-body font-control text-primary outline-none data-highlighted:bg-fill-ghost-selected data-open:bg-fill-ghost-selected data-disabled:pointer-events-none data-disabled:opacity-disabled data-[variant=destructive]:text-danger data-inset:ps-9 [&>svg]:pointer-events-none [&>svg]:mx-0.5 [&>svg]:shrink-0 [&>svg:not([class*='size-'])]:size-4"

export const { Menu, MenuTrigger, MenuGroup, createMenuController } = M

type PopupProps<P> = ComponentProps<typeof M.MenuContent<P>> & {
  width?: "default" | "content"
  /** No surface of its own: the items float over the page, each drawing itself (Make's new-item pills). */
  bare?: boolean
}

/** t3code's MenuPopup: bottom, centred, 4px out; the popup holds t3code's viewport div around the items. */
export function MenuContent<P = unknown>(props: PopupProps<P>) {
  return (
    <M.MenuContent<P>
      container={document.body}
      side="bottom"
      align="center"
      sideOffset={4}
      {...omit(props, "class", "children", "width", "bare")}
      class={withClass(props.bare ? "z-[130] origin-(--transform-origin) overflow-visible border-0 bg-transparent p-0 outline-none" : cn(menuPopupClass, "z-[130]", props.width === "content" ? "w-max min-w-0" : "min-w-[min(10rem,calc(100vw-2rem))]"), props.class)}
    >
      {(state) => <div class={props.bare ? "flex flex-col items-end gap-2 p-1" : menuViewportClass}>{typeof props.children === "function" ? (props.children as (s: typeof state) => JSX.Element)(state) : props.children}</div>}
    </M.MenuContent>
  )
}
export { MenuContent as MenuPopup }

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
