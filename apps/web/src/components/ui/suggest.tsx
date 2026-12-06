import { omit, type ComponentProps } from "solid-js"
import type { JSX } from "@solidjs/web"
import * as T from "@ui-sdk/solid/trigger-menu"
import { cn } from "~/lib/utils"
import { menuItemClass, menuPopupClass, menuViewportClass } from "./menu"

/**
 * The suggestion list a text editor drives (the composer's @, # and / menus), on ui-sdk TriggerMenu. ui-sdk owns the
 * match, the highlight, the keys, the ARIA on the editor and the popup, which it puts in the top layer and positions; an
 * editor that is not a textarea connects through `editor` (a TextEditorAdapter). Drawn as Duet's Menu: the popover
 * surface with the panel ring and shadow, control-height rows that take the selected fill when highlighted, and muted
 * footnote group labels.
 */
export const { TriggerMenu: Suggest, TriggerMenuStatus: SuggestStatus, TriggerMenuGroup: SuggestGroup, createTriggerMenuController: createSuggestController } = T
export type { EditorChange as SuggestEditorChange, TextEditorAdapter as SuggestEditor, TriggerMenuController as SuggestController, TriggerMenuSelectDetails as SuggestSelectDetails, TriggerDefinition as SuggestTrigger } from "@ui-sdk/solid/trigger-menu"

/** The characters that open the composer's suggestions: @ helpers, files, apps; # channels; / skills and commands. */
export type TriggerChar = "@" | "#" | "/"

/**
 * How each trigger matches. A file path after @ may hold slashes (`@src/chat/composer.tsx`), so a slash inside an @
 * query belongs to that query instead of opening the / menu; # and / queries stop at a slash.
 */
export const TRIGGER_RULES: readonly { readonly char: TriggerChar; readonly pattern: RegExp; readonly maxLength: number }[] = [
  { char: "@", pattern: /[^\s@#\ufffc]/u, maxLength: 80 },
  { char: "#", pattern: /[^\s@#/\ufffc]/u, maxLength: 40 },
  { char: "/", pattern: /[^\s@#/\ufffc]/u, maxLength: 40 },
]

/** The mention chip a chosen suggestion inserts, carried in a ui-sdk token's data. */
export interface MentionToken {
  readonly kind: string
  readonly value: string
  readonly label: string
}

/** The popup and its listbox: above the anchor by default, as wide as the anchor allows, scrolling inside Duet's 6px inset. */
export function SuggestContent(props: Omit<ComponentProps<typeof T.TriggerMenuContent>, "children" | "class"> & { class?: string; label: string; children: JSX.Element }) {
  return (
    <T.TriggerMenuContent
      container={document.body}
      side="top"
      align="start"
      sideOffset={8}
      collisionPadding={8}
      {...omit(props, "class", "children", "label")}
      // A list with no option in it (the frame before a query's rows land) draws nothing.
      class={cn(menuPopupClass, "z-[130] max-h-(--available-height) not-has-[[role=option]]:hidden", props.class)}
    >
      <T.TriggerMenuList aria-label={props.label} class={cn(menuViewportClass, "max-h-[min(var(--available-height),20rem)] overscroll-y-contain scroll-py-1.5")}>
        {props.children}
      </T.TriggerMenuList>
    </T.TriggerMenuContent>
  )
}

/** One suggestion: Duet's menu row. Pressing it keeps focus in the editor (ui-sdk), so the caret never leaves. */
export function SuggestItem<V = string>(props: ComponentProps<typeof T.TriggerMenuItem<V>> & { class?: string }) {
  return <T.TriggerMenuItem<V> {...omit(props, "class")} class={cn(menuItemClass, "cursor-default", props.class)} />
}

/** A group's heading: Duet's muted footnote label. */
export function SuggestGroupLabel(props: ComponentProps<typeof T.TriggerMenuGroupLabel> & { class?: string }) {
  return <T.TriggerMenuGroupLabel {...omit(props, "class")} class={cn("px-2.5 py-1 text-footnote font-medium text-muted", props.class as string)} />
}
