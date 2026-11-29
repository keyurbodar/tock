import { createStore } from "solid-js"
import type { Comment, CommentsByRef, Reaction, ReactionActor, ReactionPreview, ReactionsByRef } from "@tock/protocol"
import { socket } from "../lib/socket"
import { app, setApp, titleOf } from "./app"
import { addNote } from "./notes"
import { tokens } from "@tock/tokens"

export const [reactions, setReactions] = createStore<{ chats: Record<string, Record<string, Reaction[]>> }>({ chats: {} })

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null

const loadedAt = new Map<string, number>()

/** Badges move only for reactions that land after a chat's reactions loaded, so opening a chat shows them at rest. */
export const settledSince = (sessionId: string) => performance.now() - (loadedAt.get(sessionId) ?? Infinity) > tokens.motion.duration.menu

/** Comments on message units, held like reactions: grouped by chat, then by ref. */
export const [comments, setComments] = createStore<{ chats: Record<string, Record<string, Comment[]>> }>({ chats: {} })

/** chat.subscribe hands the chat's reactions and comments over grouped by ref; they replace what was held, so a reload is the truth. */
export function loadReactions(sessionId: string, byRef: ReactionsByRef | undefined, notes?: CommentsByRef) {
  if (!loadedAt.has(sessionId)) loadedAt.set(sessionId, performance.now())
  setReactions((s) => void (s.chats[sessionId] = Object.fromEntries(Object.entries(byRef ?? {}).map(([ref, list]) => [ref, [...list]]))))
  setComments((s) => void (s.chats[sessionId] = Object.fromEntries(Object.entries(notes ?? {}).map(([ref, list]) => [ref, [...list]]))))
}

function applyComment(sessionId: string, comment: Comment, on: boolean) {
  setComments((s) => {
    const chat = (s.chats[sessionId] ??= {})
    const list = (chat[comment.ref] ?? []).filter((item) => item.id !== comment.id)
    chat[comment.ref] = on ? [...list, comment].sort((a, b) => a.at - b.at) : list
  })
}

export const commentsOf = (sessionId: string, ref: string): readonly Comment[] => comments.chats[sessionId]?.[ref] ?? []

/** Saves a comment; the server's copy (with its id) replaces nothing locally until it answers, so a refusal leaves no ghost. */
export async function addComment(sessionId: string, ref: string, text: string): Promise<boolean> {
  try {
    const comment = await socket.request<Comment>("comment.add", { sessionId, ref, text })
    applyComment(sessionId, comment, true)
    return true
  } catch {
    return false
  }
}

/** Removes a comment at once; a refusal puts it back. */
export async function deleteComment(sessionId: string, comment: Comment) {
  applyComment(sessionId, comment, false)
  try {
    await socket.request("comment.delete", { sessionId, commentId: comment.id })
  } catch {
    applyComment(sessionId, comment, true)
  }
}

socket.onEvent(({ event, payload }) => {
  if (event !== "comment" || !isRecord(payload) || typeof payload.sessionId !== "string" || !isRecord(payload.comment)) return
  const comment = payload.comment as unknown as Comment
  if (typeof comment.id === "string" && typeof comment.ref === "string") applyComment(payload.sessionId, comment, payload.on === true)
})

/** One reaction per actor per ref: on sets (replacing the actor's old one), off takes it away. */
function apply(sessionId: string, reaction: Reaction, on: boolean) {
  setReactions((s) => {
    const chat = (s.chats[sessionId] ??= {})
    const rest = (chat[reaction.ref] ?? []).filter((item) => item.by !== reaction.by)
    chat[reaction.ref] = on ? [...rest, reaction] : rest
  })
}

/** What sits on a message: your emoji and toast's, each at most one. */
export function badgesOf(sessionId: string, ref: string): { readonly me?: string; readonly toast?: string } {
  const list = reactions.chats[sessionId]?.[ref] ?? []
  return { me: list.find((item) => item.by === "me")?.emoji, toast: list.find((item) => item.by === "toast")?.emoji }
}

/**
 * Taps an emoji: a new one replaces yours, the one you already have takes it off. It shows at once and the server
 * keeps the same rule; a refusal puts back what was there.
 */
export async function setReaction(sessionId: string, ref: string, emoji: string) {
  const before = badgesOf(sessionId, ref).me
  const on = before !== emoji
  apply(sessionId, { ref, emoji, by: "me", at: Date.now() }, on)
  try {
    await socket.request("reaction.set", { sessionId, ref, emoji, on })
  } catch {
    apply(sessionId, { ref, emoji: before ?? emoji, by: "me", at: Date.now() }, before !== undefined)
  }
}

/** The sidebar row's words for a chat whose newest activity is a reaction, as the row's "you: …" grammar. */
export const reactionLine = (reaction: ReactionPreview) => `${reaction.by === "me" ? "you" : "toast"} reacted ${reaction.emoji} to “${reaction.excerpt}”`

socket.onEvent(({ event, payload }) => {
  if (event !== "reaction" || !isRecord(payload) || typeof payload.sessionId !== "string" || typeof payload.ref !== "string" || typeof payload.emoji !== "string") return
  const sessionId = payload.sessionId
  const by: ReactionActor = payload.by === "toast" ? "toast" : "me"
  const on = payload.on === true
  const latest = isRecord(payload.latest) ? (payload.latest as unknown as ReactionPreview) : null
  apply(sessionId, { ref: payload.ref, emoji: payload.emoji, by, at: typeof payload.at === "number" ? payload.at : Date.now() }, on)
  setApp((s) => {
    const known = s.sessions.find((session) => session.id === sessionId)
    if (known) Object.assign(known, { reaction: latest })
  })
  if (by !== "toast" || !on || (!document.hidden && location.pathname === `/t/${sessionId}`)) return
  addNote({ id: `react:${sessionId}:${latest ? `${latest.by}:${latest.emoji}:${latest.excerpt}` : String(payload.emoji)}`, chat: sessionId, tone: "done", title: titleOf(app.sessions.find((session) => session.id === sessionId)), body: latest ? reactionLine(latest) : `toast reacted ${payload.emoji}` })
})
