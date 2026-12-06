import type { IconName } from "~/components/ui/icon"
/** The panes' fixtures: Duet's tasks, Make items and templates, as the screens show them. */

export type TaskStatus = "working" | "needs-input" | "idle" | "ready" | "done"
export interface Task {
  id: string
  title: string
  status: TaskStatus
  /** The line under the status: what the task is doing or asking. */
  note: string
  /** The row's time, as Duet writes it (now, 1h, 3h). */
  age: string
  /** Just added: the row glints while it settles. */
  fresh?: boolean
  /** Made from Add a task, so its page greets it as new. */
  made?: boolean
  /** All tab only: done earlier today. */
  resolved?: boolean
}

export type MakeKind = "Whiteboard" | "Design" | "Data" | "Presentation" | "Document" | "Web page"
export interface MakeItem {
  id: string
  title: string
  type: MakeKind
  when: string
  working?: boolean
}

export const MAKE_KINDS: readonly { kind: MakeKind; icon: IconName; tone: "orange" | "purple" | "yellow" | "blue" }[] = [
  { kind: "Whiteboard", icon: "shapes", tone: "orange" },
  { kind: "Design", icon: "palette", tone: "purple" },
  { kind: "Data", icon: "chart-spline", tone: "purple" },
  { kind: "Presentation", icon: "presentation", tone: "yellow" },
  { kind: "Document", icon: "file-text", tone: "blue" },
  { kind: "Web page", icon: "globe", tone: "orange" },
]

/** The big card at the top of Make cycles through these, typing each prompt. */
export const MAKE_HERO: readonly { kind: MakeKind; prompt: string }[] = [
  { kind: "Document", prompt: "A one-page brief for Friday" },
  { kind: "Web page", prompt: "A booking page for my bike shop" },
  { kind: "Design", prompt: "A poster for the meetup" },
]

export const MAKE_TEMPLATES: readonly { name: string; note: string; prompt: string }[] = [
  { name: "Daily todo", note: "A checklist for your day", prompt: "Make me a page called “Daily todo”: today’s date, what’s on my calendar, what I’ve asked you to keep track of, and a short checklist for the day." },
  { name: "Emails to answer", note: "Mail that needs a reply", prompt: "Make me a page called “Emails to answer”: the mail that needs a reply, sorted by urgency, with who it’s from and what they want in a line each." },
  { name: "Calendar scheduler", note: "Find time for anything", prompt: "Make me a page that finds open time on my calendar for anything I ask." },
  { name: "Morning brief", note: "Your day at a glance", prompt: "Make me a page called “Morning brief”: the day ahead, first meeting and when to leave, the weather, and anything that came in overnight." },
]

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

export const fixtureChanged: readonly { id: string; title: string; type: MakeKind | "File"; when: string }[] = [
  { id: "c-tds", title: "Tock Design System", type: "Design", when: "12 min. ago" },
  { id: "c-x", title: "X growth sample", type: "Web page", when: "3 hr. ago" },
  { id: "c-brief", title: "mascot-brief.md", type: "File", when: "3 hr. ago" },
]

/** What an opened page shows: its sample body, where there is one. The X growth sample is the one Duet's screen 24 opens. */
export const fixturePageBodies: Record<string, { lede: string; table?: { head: readonly string[]; rows: readonly (readonly string[])[] } }> = {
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

/** What a task's page says when it opens. */
export const taskOpening = (task: Task) =>
  task.made
    ? { message: "Hi, I’ve picked this up. Is there anything you’d like done here, or is it another test?", check: "Check whether there’s anything to do or it’s a test" }
    : task.status === "needs-input"
      ? { message: "Got it, I’m on this one. Anything you’d like done here, or is it another test?", check: "Check what you’d like done" }
      : { message: `I’ve picked up your “${task.title}” task. What would you like done for it, or were you just trying out handing tasks over?`, check: "Find out what you’d like done for this task" }
