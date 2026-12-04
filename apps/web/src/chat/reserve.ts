import { createSignal } from "solid-js"

/**
 * The composer's and the follow-up row's live heights. Each reader binds them as its own custom property, so a composer
 * resize restyles only the elements that use the height instead of the whole thread pane. Unset, --composer-reserve
 * falls back to its registered resting height.
 */
export const [composerReserve, setComposerReserve] = createSignal<string>()
export const [followupReserve, setFollowupReserve] = createSignal("0px")
