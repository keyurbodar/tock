import type { Reaction, ReactionActor, ReactionPreview, ReactionsByRef } from "@tock/protocol";
import { plainMarkdown } from "./plain.js";

type Row = { ref: string; emoji: string; actor: string; at: number };

interface RefEntry {
  readonly id: { toString(): string } | string;
  readonly model?: readonly { readonly role: string; readonly content: unknown }[];
}

const EXCERPT_MAX = 40;

const textOf = (content: unknown): string =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.map((block: { type?: string; text?: unknown } | undefined) => (block?.type === "text" && typeof block.text === "string" ? block.text : "")).join(" ")
      : "";

const clip = (text: string) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > EXCERPT_MAX ? `${flat.slice(0, EXCERPT_MAX - 1).trimEnd()}…` : flat;
};

/** The words a message ref points at: a user message ("entry:index") or one agent text block ("entry:index:block"). */
export function excerptOf(entries: readonly RefEntry[], ref: string): string {
  const [entryId, index, block] = ref.split("#", 1)[0]!.split(":");
  const message = entries.find((entry) => String(entry.id) === entryId)?.model?.[Number(index)];
  if (!message) return "";
  const content = block === undefined ? message.content : Array.isArray(message.content) ? [message.content[Number(block)]] : message.content;
  return clip(plainMarkdown(textOf(content)));
}

/** The newest user message's ref, the default target when the agent reacts. */
export function latestUserRef(entries: readonly RefEntry[]): string | undefined {
  for (let e = entries.length - 1; e >= 0; e--) {
    const model = entries[e]!.model ?? [];
    for (let m = model.length - 1; m >= 0; m--) if (model[m]!.role === "user") return `${String(entries[e]!.id)}:${m}`;
  }
  return undefined;
}

/**
 * Emoji reactions: at most one per actor per message ref. A new emoji replaces the actor's old one and the same emoji
 * again takes it off, for you and for toast's react tool alike. Nothing else stores them, so a resubscribe reads them
 * straight from here.
 */
export class Reactions {
  constructor(
    private readonly sql: SqlStorage,
    private readonly now: () => number = () => Date.now(),
  ) {
    sql.exec(
      `CREATE TABLE IF NOT EXISTS tock_reactions (
        session TEXT NOT NULL,
        ref TEXT NOT NULL,
        emoji TEXT NOT NULL,
        actor TEXT NOT NULL,
        at INTEGER NOT NULL,
        PRIMARY KEY (session, ref, emoji, actor)
      )`,
    );
    sql.exec(
      `DELETE FROM tock_reactions WHERE rowid IN (
        SELECT a.rowid FROM tock_reactions a JOIN tock_reactions b
          ON a.session = b.session AND a.ref = b.ref AND a.actor = b.actor AND (b.at > a.at OR (b.at = a.at AND b.rowid > a.rowid))
      )`,
    );
  }

  /**
   * Sets the actor's reaction on a ref. on: false takes it off; on: true with a new emoji replaces the old one, and with
   * the emoji it already has takes it off. Reports the outcome and the emoji it replaced.
   */
  set(session: string, ref: string, emoji: string, by: ReactionActor, on: boolean): { changed: boolean; on: boolean; previous: string | null; reaction: Reaction } {
    const at = this.now();
    const previous = this.sql.exec<{ emoji: string }>("SELECT emoji FROM tock_reactions WHERE session = ? AND ref = ? AND actor = ?", session, ref, by).toArray()[0]?.emoji ?? null;
    const remove = !on || previous === emoji;
    if (remove) {
      if (previous === null || (!on && previous !== emoji)) return { changed: false, on: false, previous, reaction: { ref, emoji, by, at } };
      this.sql.exec("DELETE FROM tock_reactions WHERE session = ? AND ref = ? AND actor = ?", session, ref, by);
      return { changed: true, on: false, previous, reaction: { ref, emoji: previous, by, at } };
    }
    if (previous !== null) this.sql.exec("DELETE FROM tock_reactions WHERE session = ? AND ref = ? AND actor = ?", session, ref, by);
    this.sql.exec("INSERT INTO tock_reactions (session, ref, emoji, actor, at) VALUES (?, ?, ?, ?, ?)", session, ref, emoji, by, at);
    return { changed: true, on: true, previous, reaction: { ref, emoji, by, at } };
  }

  list(session: string): ReactionsByRef {
    const out: Record<string, Reaction[]> = {};
    for (const row of this.sql.exec<Row>("SELECT ref, emoji, actor, at FROM tock_reactions WHERE session = ? ORDER BY at, rowid", session))
      (out[row.ref] ??= []).push({ ref: row.ref, emoji: row.emoji, by: row.actor as ReactionActor, at: row.at });
    return out;
  }

  /** The newest reaction with an excerpt of the message it landed on, or null when the chat has none. */
  preview(session: string, entries: readonly RefEntry[]): ReactionPreview | null {
    const row = this.sql.exec<Row>("SELECT ref, emoji, actor, at FROM tock_reactions WHERE session = ? ORDER BY at DESC, rowid DESC LIMIT 1", session).toArray()[0];
    if (!row) return null;
    return { by: row.actor as ReactionActor, emoji: row.emoji, excerpt: excerptOf(entries, row.ref), at: row.at };
  }
}
