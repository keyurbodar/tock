import { omit, type ComponentProps } from "solid-js"
import * as T from "@ui-sdk/solid/toolbar"
import { buttonClass, IconButton, type ButtonSize, type ButtonVariant } from "./button"
import { cn } from "~/lib/utils"

/**
 * Toolbars on ui-sdk Toolbar: a row of controls with one tab stop and arrow keys between them. The parts lay out and
 * nothing more; ToolbarButton is Duet's Button and ToolbarIconButton its icon-only button with the tooltip.
 */
export const { ToolbarLink, ToolbarInput } = T

type ButtonPartProps = Omit<ComponentProps<typeof T.ToolbarButton>, "class">

export function ToolbarButton(props: ButtonPartProps & { variant?: ButtonVariant; size?: ButtonSize; class?: string }) {
  return <T.ToolbarButton data-cds="Button" {...omit(props, "variant", "size", "class")} class={buttonClass(props.variant, props.size, props.class)} />
}

type IconButtonProps = ComponentProps<typeof IconButton>

/** The toolbar's part carries the roving tab stop and the handlers; IconButton draws it and names it in a tooltip. */
export function ToolbarIconButton(props: Omit<ButtonPartProps, "children"> & Pick<IconButtonProps, "label" | "size" | "variant" | "side" | "tip" | "class" | "children">) {
  return (
    <T.ToolbarButton
      {...omit(props, "label", "size", "variant", "side", "tip", "class", "children")}
      render={(part) => (
        <IconButton {...(part as object)} label={props.label} size={props.size} variant={props.variant} side={props.side} tip={props.tip} class={props.class}>
          {props.children}
        </IconButton>
      )}
    />
  )
}

export function Toolbar(props: Omit<ComponentProps<typeof T.Toolbar>, "class"> & { class?: string }) {
  return <T.Toolbar {...omit(props, "class")} class={cn("flex items-center gap-xs", props.class)} />
}

export function ToolbarGroup(props: Omit<ComponentProps<typeof T.ToolbarGroup>, "class"> & { class?: string }) {
  return <T.ToolbarGroup {...omit(props, "class")} class={cn("flex items-center", props.class)} />
}

/** Duet's joined-button divider: a pixel of the secondary fill, as tall as the buttons beside it. */
export function ToolbarSeparator(props: Omit<ComponentProps<typeof T.ToolbarSeparator>, "class"> & { class?: string }) {
  return <T.ToolbarSeparator {...omit(props, "class")} class={cn("w-px shrink-0 self-stretch bg-fill-secondary", props.class)} />
}
