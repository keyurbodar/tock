import type { JSX } from "@solidjs/web"

/**
 * The suggestion list a text editor drives (the composer's @, # and / menus). Focus stays in the editor, so this is the
 * ARIA listbox-with-active-descendant pattern ui-sdk has no part for (its Combobox and Autocomplete own their input).
 * It lives here, in ~/components/ui, so apps never write the roles themselves.
 */
export function SuggestList(props: { label: string; kind?: string; ref?: (el: HTMLDivElement) => void; children: JSX.Element; class?: string; style?: JSX.CSSProperties }) {
  return (
    <div ref={props.ref} role="listbox" aria-label={props.label} data-kind={props.kind} class={props.class} style={props.style}>
      {props.children}
    </div>
  )
}

export function SuggestOption(props: { active: boolean; onHover: () => void; onPick: () => void; class?: string; children: JSX.Element }) {
  return (
    <div role="option" class={props.class} aria-selected={props.active ? "true" : "false"} data-highlighted={props.active ? "" : undefined} onPointerMove={() => props.onHover()} onMouseDown={(event) => (event.preventDefault(), props.onPick())}>
      {props.children}
    </div>
  )
}

/** A hidden native file picker, opened by whatever control holds its ref. */
export function FilePicker(props: { ref: (el: HTMLInputElement) => void; multiple?: boolean; onFiles: (files: File[]) => void }) {
  return <input ref={props.ref} type="file" multiple={props.multiple} hidden onChange={(event) => (props.onFiles([...(event.currentTarget.files ?? [])]), (event.currentTarget.value = ""))} />
}
