import {
  MAKE_HERO,
  MAKE_KINDS,
  MAKE_TEMPLATES,
  taskOpening,
  type MakeItem,
  type MakeKind,
  type Task,
  type TaskStatus,
  type WorkspaceChangedItem,
  type WorkspacePageBody,
  type WorkspaceSource,
} from "~/state/workspace-source"
import { fixtureFiles } from "./files"
/** The panes' fixtures: Duet's tasks, Make items and templates, as the screens show them. */

export { MAKE_HERO, MAKE_KINDS, MAKE_TEMPLATES, taskOpening, type MakeItem, type MakeKind, type Task, type TaskStatus }

export const fixtureTasks: Task[] = [
  { id: "t-hi", title: "hi", status: "working", note: "Find out what this task should cover", age: "now" },
  { id: "t-capture", title: "test capture", status: "idle", note: "", age: "1h" },
  { id: "t-test", title: "test", status: "needs-input", note: "confirm to close out the task (shown as ready to mark done)", age: "1h" },
  { id: "t-test-2", title: "test", status: "idle", note: "", age: "3h" },
  { id: "t-ref", title: "Collect reference posts for the template designs", status: "ready", note: "Medium priority", age: "5h", resolved: false },
  { id: "t-brand", title: "Choose brand colors for basehub visuals", status: "ready", note: "High priority", age: "5h", resolved: false },
]

export const fixtureMakes: MakeItem[] = [
  { id: "m-allo", title: "Allo, tuned", type: "Web page", when: "24 hr. ago" },
  { id: "m-how", title: "How Claude Duet Works", type: "Web page", when: "3 days ago" },
  { id: "m-u1", title: "Untitled", type: "Design", when: "last wk." },
  { id: "m-u2", title: "Untitled", type: "Design", when: "last wk." },
  { id: "m-kiko", title: "Kiko Redesign — 10 Directions", type: "Design", when: "last wk." },
]

export const fixtureChanged: readonly WorkspaceChangedItem[] = [
  { id: "c-tds", title: "Tock Design System", type: "Design", when: "12 min. ago" },
  { id: "c-x", title: "X growth sample", type: "Web page", when: "3 hr. ago" },
  { id: "c-brief", title: "mascot-brief.md", type: "File", when: "3 hr. ago" },
]

/** What an opened page shows: its sample body, where there is one. The X growth sample is the one Duet's screen 24 opens. */
export const fixturePageBodies: Record<string, WorkspacePageBody> = {
  "c-x": {
    lede: "Six weeks of made-up follower growth for basehub, AIonBase and robinhub.",
    table: {
      head: ["Account", "Wk 1", "Wk 2", "Wk 3", "Wk 4", "Wk 5", "Wk 6"],
      rows: [
        ["basehub", "41.2k", "42.0k", "43.1k", "44.6k", "45.9k", "47.3k"],
        ["AIonBase", "12.8k", "13.4k", "13.9k", "14.1k", "14.8k", "15.6k"],
        ["robinhub", "27.5k", "27.9k", "28.8k", "29.4k", "30.7k", "31.2k"],
      ],
    },
  },
}

export function createFixtureWorkspaceSource(postTaskAsk: (task: Task) => void): WorkspaceSource {
  return {
    initialTasks: () => fixtureTasks.map((task) => ({ ...task })),
    initialMakes: () => fixtureMakes.map((make) => ({ ...make })),
    changed: () => fixtureChanged,
    pageBody: (id) => fixturePageBodies[id],
    files: () => fixtureFiles,
    postTaskAsk,
  }
}
