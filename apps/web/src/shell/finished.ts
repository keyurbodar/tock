import { toast } from "@tock/ui/toast"

/** How long a "finished elsewhere" toast stays up. */
const HOLD_MS = 6000

/** A chat you are not looking at finishes: a toast says so; the chat turns unread on the server's read cursor. */
export function finishedElsewhere(chat: string, title: string, body: string) {
  toast(title, { description: body, id: "finished:" + chat, duration: HOLD_MS })
}
