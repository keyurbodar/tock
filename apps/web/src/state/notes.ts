import { createStore, snapshot } from "solid-js"
import { idb } from "../lib/idb"
import { rpc } from "../lib/rpc"
import { dayLabel } from "../lib/time"

export type Tone = "needs" | "done" | "failed"

export interface Note {
  readonly id: string
  /** The chat it is about; notes about the same chat stack into one card. */
  readonly chat: string | undefined
  readonly tone: Tone
  readonly title: string
  readonly body: string
  readonly at: number
  readonly read: boolean
}

export const [notes, setNotes] = createStore<{ list: Note[]; loaded: boolean }>({ list: [], loaded: false })

/** The local copy paints the centre at once; the server's list (notes.list) is the truth and replaces it when it lands. */
const save = () => void idb.put("sessions", "notes", snapshot(notes.list))
const send = (type: "notes.put" | "notes.read" | "notes.drop", body: Record<string, unknown>) => void rpc.call(type, body as never).catch(() => undefined)

function upsert(list: readonly Note[]) {
  setNotes((s) => {
    for (const note of list) {
      const at = s.list.findIndex((old) => old.id === note.id)
      if (at >= 0) s.list.splice(at, 1)
      s.list.push(note)
    }
    s.list.sort((a, b) => b.at - a.at)
  })
  save()
}

export async function loadNotes() {
  const saved = await idb.get<Note[]>("sessions", "notes")
  if (saved?.length && !notes.loaded) setNotes((s) => void (s.list = [...saved]))
  const fresh = (await rpc.call("notes.list", {}).catch(() => undefined)) as Note[] | undefined
  setNotes((s) => {
    if (fresh) s.list = fresh.map((note) => ({ ...note, chat: note.chat ?? undefined }))
    s.loaded = true
  })
  save()
}

rpc.onState((state) => state === "open" && void loadNotes())
rpc.subscribe("events:notes", "events.subscribe", {}, ({ event, payload }: { event: string; payload: unknown }) => {
  if (event !== "notes.sync" || !payload || typeof payload !== "object") return
  const sync = payload as { put?: Note[]; read?: { chat: string | null; all: boolean }; drop?: string[] }
  if (sync.put) upsert(sync.put.map((note) => ({ ...note, chat: note.chat ?? undefined })))
  if (sync.read) setNotes((s) => s.list.forEach((note) => (sync.read!.all || note.chat === sync.read!.chat) && ((note as { read: boolean }).read = true)))
  if (sync.drop) setNotes((s) => void (s.list = s.list.filter((note) => !sync.drop!.includes(note.id))))
  save()
})

/** Raises a note. Its id names the event (push:<ts>, turn:<chat>:<at>, …), so two tabs raising the same event make one note. */
export function addNote(note: Omit<Note, "at" | "read"> & { at?: number }) {
  const full: Note = { ...note, at: note.at ?? Date.now(), read: false }
  if (notes.list.some((old) => old.id === full.id && old.body === full.body)) return
  upsert([full])
  send("notes.put", { notes: [{ ...full, chat: full.chat ?? null }] })
}

/** A chat waiting on you keeps exactly one Needs you note, replaced when the question changes and gone once answered. */
export function needsNote(chat: string, title: string, question: string | null | undefined) {
  const id = `needs:${chat}`
  const current = notes.list.find((note) => note.id === id)
  if (question && current?.body === question) return
  if (!question) {
    if (!current) return
    setNotes((s) => void (s.list = s.list.filter((note) => note.id !== id)))
    save()
    return send("notes.drop", { ids: [id] })
  }
  addNote({ id, chat, tone: "needs", title, body: question })
}

export function markAllRead() {
  setNotes((s) => s.list.forEach((note) => ((note as { read: boolean }).read = true)))
  save()
  send("notes.read", { all: true })
}

export function readChat(chat: string) {
  if (!notes.list.some((note) => note.chat === chat && !note.read)) return
  setNotes((s) => s.list.forEach((note) => note.chat === chat && ((note as { read: boolean }).read = true)))
  save()
  send("notes.read", { chat })
}

export const unreadNotes = () => notes.list.filter((note) => !note.read).length

export interface Group {
  readonly key: string
  readonly tone: Tone
  readonly notes: readonly Note[]
}

/** Newest first, one card per chat; a chat waiting on you is filed under "Needs you" even if older notes say done; the rest under the day of their newest note. */
export function groups(): { needs: Group[]; days: { label: string; groups: Group[] }[] } {
  const byKey = new Map<string, Note[]>()
  for (const note of notes.list) {
    const key = note.chat ?? note.id
    byKey.set(key, [...(byKey.get(key) ?? []), note])
  }
  const all = [...byKey].map(([key, list]): Group => ({ key, tone: list[0]!.tone, notes: list }))
  const days = new Map<string, Group[]>()
  for (const group of all.filter((group) => group.tone !== "needs")) {
    const label = dayLabel(group.notes[0]!.at)
    days.set(label, [...(days.get(label) ?? []), group])
  }
  return { needs: all.filter((group) => group.tone === "needs"), days: [...days].map(([label, list]) => ({ label, groups: list })) }
}
