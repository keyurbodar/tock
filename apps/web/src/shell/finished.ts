import { toast } from "~/components/ui/toast"
import { behavior } from "@tock/tokens/cds"

/** A chat you are not looking at finishes: a toast says so; the chat turns unread on the server's read cursor. */
export function finishedElsewhere(chat: string, title: string, body: string) {
  toast(title, { description: body, id: "finished:" + chat, duration: behavior.finishedToastMs })
}
