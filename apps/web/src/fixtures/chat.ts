/** What the fixture agent says in the chat when a task it picked up needs you. */
import { rpc } from "~/lib/rpc"
import type { Task } from "./workspace"
import { DESIGN_THREAD_ID } from "./data"
import type { FixtureConnection } from "./connection"

export function postTaskAsk(task: Task) {
  if (!import.meta.env.VITE_FIXTURES) return
  ;(rpc as unknown as FixtureConnection).post(DESIGN_THREAD_ID, `I’ve picked up your new “${task.title}” task, and it will ask you on its page what you’d like done.`)
}
