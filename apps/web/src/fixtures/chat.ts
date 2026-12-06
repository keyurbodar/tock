/** What the fixture agent says in the chat when a task it picked up needs you. */
import type { Task } from "~/state/workspace-source"
import { DESIGN_THREAD_ID } from "./data"
import type { FixtureConnection } from "./connection"

let activeFixtureConnection: FixtureConnection | null = null

export function setActiveFixtureConnection(connection: FixtureConnection): void {
  activeFixtureConnection = connection
}

export function postTaskAsk(task: Task): void {
  if (!import.meta.env.VITE_FIXTURES || activeFixtureConnection === null) return
  activeFixtureConnection.post(
    DESIGN_THREAD_ID,
    `I’ve picked up your new “${task.title}” task, and it will ask you on its page what you’d like done.`,
  )
}
