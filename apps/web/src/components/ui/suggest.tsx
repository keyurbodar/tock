import type { JSX } from "@solidjs/web"

/**
 * The suggestion list a text editor drives (the composer's @, # and / menus). Focus stays in the editor, so this is the
 * ARIA listbox-with-active-descendant pattern ui-sdk has no part for (its Combobox and Autocomplete own their input).
 * It lives here, in ~/components/ui, so apps never write the roles themselves.
 */
export function SuggestList(props: { label: string; kind?: string; ref?: (el: HTMLDivElement) => void; children: JSX.Element; class?: string; style?: JSX.CSSProperties; onScroll?: (event: Event & { currentTarget: HTMLDivElement }) => void }) {
  return (
    <div ref={props.ref} role="listbox" aria-label={props.label} data-kind={props.kind} class={props.class} style={props.style} onScroll={props.onScroll}>
      {props.children}
    </div>
  )
}

export function SuggestOption(props: { active: boolean; onHover: () => void; onPick: () => void; class?: string; children: JSX.Element; ref?: (el: HTMLDivElement) => void; id?: string; "data-composer-item-id"?: string }) {
  return (
    <div ref={props.ref} id={props.id} data-composer-item-id={props["data-composer-item-id"]} role="option" class={props.class} aria-selected={props.active ? "true" : "false"} data-highlighted={props.active ? "" : undefined} onPointerMove={() => props.onHover()} onMouseDown={(event) => (event.preventDefault(), props.onPick())}>
      {props.children}
    </div>
  )
}
