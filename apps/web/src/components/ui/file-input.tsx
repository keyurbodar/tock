import { omit, type ComponentProps } from "solid-js"
import * as F from "@ui-sdk/solid/file-input"
import { buttonClass, type ButtonSize, type ButtonVariant } from "./button"
import { cn } from "~/lib/utils"

/** Choosing files on ui-sdk FileInput: the trigger is Duet's Button, the dropzone a field-ringed area that takes the accent while a file is over it. */
export const { createFileInputController, FileInput, FileInputList, FileInputItem, FileInputItemRemove, formatFileSize } = F
export type { FileInputController } from "@ui-sdk/solid/file-input"

export function FileInputTrigger(props: Omit<ComponentProps<typeof F.FileInputTrigger>, "class"> & { class?: string; variant?: ButtonVariant; size?: ButtonSize }) {
  return <F.FileInputTrigger {...omit(props, "class", "variant", "size")} class={buttonClass(props.variant ?? "secondary", props.size ?? "sm", props.class)} />
}

export function FileInputDropzone(props: ComponentProps<typeof F.FileInputDropzone>) {
  return <F.FileInputDropzone {...omit(props, "class")} class={cn("flex flex-col items-center gap-sm rounded p-lg text-body text-secondary shadow-field-ring data-dragging:shadow-focus", props.class as string | undefined)} />
}
