/**
 * Front-end fixtures: what the app shows when it runs without a server (`VITE_FIXTURES=1`). The copy is Duet's, from the
 * screens the design was matched against, so every surface has real content to lay out.
 */
import { MAIN_THREAD_ID, type EntryRecord, type ThreadRow } from "@tock/protocol"

export const DESIGN_THREAD_ID = "6f1c2d3e-4a5b-4c6d-8e7f-90a1b2c3d4e5"

/** Today at a time; each call a second later than the last at the same minute, so every message keeps its own id. */
let tick = 0
const today = (hours: number, minutes: number) => {
  const at = new Date()
  at.setHours(hours, minutes, tick++ % 60, 0)
  return at.getTime()
}

let entrySeq = 0
const user = (text: string, at: number): EntryRecord => ({ id: `fx-${++entrySeq}`, kind: "message", model: [{ role: "user", content: text, timestamp: at }] })
const agent = (text: string, at: number): EntryRecord => ({
  id: `fx-${++entrySeq}`,
  kind: "message",
  model: [{ role: "assistant", stopReason: "stop", timestamp: at, content: [{ type: "text", text }] }],
})

export const fixtureEntries: Record<string, EntryRecord[]> = {
  [MAIN_THREAD_ID]: [
    agent(
      "Hi keyur, welcome! Today’s our first day working together. You can use me as your everyday Claude but you’ll notice I’m more proactive. I’ll bring you updates, complete tasks for you, and keep an eye on your calendar, emails, and more. Every day I’ll get to know you a little better. Give me feedback anytime!",
      today(17, 2),
    ),
    agent("I can’t see your apps yet. Connect a few and I’ll give you a summary of what I know about you so far.", today(17, 2)),
    user("hey , i am not sure if i got new usage or not since i just got access", today(17, 4)),
    agent("You’ve got access, so you’re set. I can’t see your usage numbers from here, but you can check them in Settings.", today(17, 4)),
    user(
      "Make me a page called “Daily todo”: today’s date, what’s on my calendar, what I’ve asked you to keep track of, and a short checklist for the day. Refresh it every morning at 7 with a routine, and pin it.",
      today(17, 32),
    ),
    user("okay stop", today(17, 32)),
    agent("Stopped. I hadn’t built any of the three pages or set any routines yet, so nothing was made.", today(17, 33)),
  ],
  [DESIGN_THREAD_ID]: [
    agent("Hello, here in channels we can focus on specific topics or work streams. Want me to suggest tasks I can do here?", today(17, 14)),
    user("Yes", today(17, 14)),
    agent(
      "Here are three things I could take on here:\n\n1. **X growth dashboard:** a design for tracking basehub, robinhub and your other Hub Block accounts.\n2. **Agent mascot:** a few original mascot concepts for your personal AI agent.\n3. **Post templates:** reusable visual layouts for your daily X posts.\n\nWhich one should I start with?",
      today(17, 14),
    ),
    agent("I’ve picked up test, and it needs a word from you before I can start. What should it cover, or were you just trying out handing tasks over?", today(17, 16)),
    agent(
      "I’ve added two more tasks: Collect reference posts for the template designs at medium priority and Choose brand colors for basehub visuals at high. Both are yours to do, so they wait until you hand one to me.",
      today(17, 22),
    ),
  ],
}

export const fixtureThreads: ThreadRow[] = [
  {
    id: MAIN_THREAD_ID,
    title: "Everything",
    preview: "Stopped. I hadn’t built any of the three pages…",
    messageCount: fixtureEntries[MAIN_THREAD_ID]!.length,
    updatedAt: today(17, 33),
    busy: false,
    needs: null,
    needsKind: null,
    meta: { title: "Everything", titleSource: "user", icon: null, tone: null, readAt: today(17, 33), pinned: false, pinnedAt: null, archived: false, settledAt: null, unread: false, folder: null, snoozedUntil: null },
  },
  {
    id: DESIGN_THREAD_ID,
    title: "design",
    preview: "I’ve added two more tasks…",
    messageCount: fixtureEntries[DESIGN_THREAD_ID]!.length,
    updatedAt: today(17, 22),
    busy: false,
    needs: null,
    needsKind: null,
    meta: { title: "design", titleSource: "user", icon: "pencil-simple", tone: "rose", readAt: today(17, 22), pinned: false, pinnedAt: null, archived: false, settledAt: null, unread: false, folder: null, snoozedUntil: null },
  },
]

/** What the fixture agent answers. A reply quotes, a greeting greets, anything else is taken on. */
export const fixtureAnswer = (text: string): string =>
  /^(hi|hey|hello)\b/i.test(text.trim()) ? "Hi Keyur, what’s up?" : "On it. I’ll post back here when it’s ready."

export const nextEntry = (role: "user" | "assistant", text: string): EntryRecord => (role === "user" ? user(text, Date.now()) : agent(text, Date.now()))
