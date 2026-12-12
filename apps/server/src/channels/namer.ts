import {
  CHANNEL_ICONS,
  CHANNEL_TONES,
  isChannelIcon,
  isChannelTone,
  type ChannelIcon,
  type ChannelTone,
} from "@kiko/protocol";
import { plainMarkdown } from "../lib/text.js";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { decodeJsonOr } from "../platform/Json.js";

export interface ChannelName {
  readonly title: string;
  readonly icon: ChannelIcon;
  readonly tone: ChannelTone;
}

export const WORDS = 5;
export const CHARS = 28;
const NAMER_INPUT_CHARS = 1200;
const NAMER_TIMEOUT_MS = 8000;

/** Each icon's home tone, so a glyph reads the same colour wherever the classifier or the model picks it. */
const TONE_OF: Partial<Record<ChannelIcon, ChannelTone>> = {
  code: "sky",
  "terminal-window": "sky",
  bug: "rose",
  "git-pull-request": "sky",
  wrench: "slate",
  "calendar-check": "rose",
  "calendar-blank": "rose",
  clock: "rose",
  "list-checks": "sage",
  "chart-line-up": "sage",
  "chart-bar": "sage",
  "currency-dollar": "teal",
  "shopping-cart": "teal",
  hash: "lilac",
  "chat-circle": "lilac",
  users: "lilac",
  "envelope-simple": "lilac",
  globe: "sand",
  "map-trifold": "sand",
  "airplane-tilt": "slate",
  "suitcase-rolling": "slate",
  "cloud-rain": "slate",
  broom: "ochre",
  lightbulb: "ochre",
  lightning: "ochre",
  star: "ochre",
  sparkle: "ochre",
  palette: "plum",
  image: "plum",
  heart: "plum",
  "pencil-simple": "plum",
  "note-pencil": "plum",
  "book-open": "sand",
  "file-text": "sand",
  flask: "teal",
  "rocket-launch": "sky",
  "lock-simple": "slate",
  "magnifying-glass": "lilac",
  question: "lilac",
  trash: "rose",
  "arrow-clockwise": "sage",
  play: "sage",
  "check-circle": "sage",
};

/** Keyword families for the fallback: the first family whose pattern matches the message names the glyph. */
const KEYWORDS: readonly (readonly [RegExp, ChannelIcon])[] = [
  [/\b(bug|error|crash|exception|stack ?trace|broken|fails?|failing)\b/i, "bug"],
  [/\b(pull request|pr|merge|branch|commit|git)\b/i, "git-pull-request"],
  [/\b(deploy|release|ship|launch)\b/i, "rocket-launch"],
  [/\b(code|function|typescript|javascript|python|rust|api|refactor|compile|regex|sql)\b/i, "code"],
  [/\b(terminal|shell|bash|cli|command)\b/i, "terminal-window"],
  [/\b(test|experiment|benchmark|research)\b/i, "flask"],
  [/\b(flight|fly|airport|trip|travel|hotel|vacation)\b/i, "airplane-tilt"],
  [/\b(pack|packing|luggage|suitcase)\b/i, "suitcase-rolling"],
  [/\b(weather|rain|forecast|storm)\b/i, "cloud-rain"],
  [/\b(map|route|directions|city|country)\b/i, "map-trifold"],
  [/\b(meeting|calendar|schedule|appointment|tomorrow|deadline)\b/i, "calendar-check"],
  [/\b(remind|reminder|timer|alarm)\b/i, "clock"],
  [/\b(todo|to-do|checklist|tasks?|plan)\b/i, "list-checks"],
  [/\b(budget|money|price|cost|invoice|tax|salary|\$\d)/i, "currency-dollar"],
  [/\b(buy|shop|shopping|order|groceries)\b/i, "shopping-cart"],
  [/\b(stock|chart|metrics?|analytics|growth|revenue|stats?)\b/i, "chart-line-up"],
  [/\b(email|mail|inbox|reply to)\b/i, "envelope-simple"],
  [/\b(team|people|hire|hiring|friends?|family)\b/i, "users"],
  [/\b(design|logo|colou?r|font|ui|ux|palette)\b/i, "palette"],
  [/\b(image|photo|picture|screenshot)\b/i, "image"],
  [/\b(write|draft|essay|blog|post|copy|poem)\b/i, "note-pencil"],
  [/\b(book|read|learn|explain|study|course)\b/i, "book-open"],
  [/\b(doc|document|pdf|file|notes?)\b/i, "file-text"],
  [/\b(clean|cleanup|organi[sz]e|tidy)\b/i, "broom"],
  [/\b(idea|brainstorm|name|names)\b/i, "lightbulb"],
  [/\b(password|secret|security|login|auth)\b/i, "lock-simple"],
  [/\b(search|find|look up|lookup)\b/i, "magnifying-glass"],
  [/\b(web|website|internet|site|url|news)\b/i, "globe"],
  [/\b(health|love|recipe|cook|food|workout)\b/i, "heart"],
  [/\?\s*$/, "question"],
];

/** A title cut at the word limit should not end mid-phrase ("Book me a flight to"). */
const TRAILING_FILLER =
  /(?:\s+(?:a|an|the|to|for|of|in|on|at|by|with|and|or|but|my|me|your|i|is|are|so|that|this|from|about|when))+$/i;

const toneFor = (icon: ChannelIcon, seed: string): ChannelTone =>
  TONE_OF[icon] ??
  CHANNEL_TONES[
    [...seed].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % CHANNEL_TONES.length
  ]!;

/** At most limit.channel-title-words words and limit.channel-title-chars characters, cut at a word, no wrapping quotes or end punctuation. */
export function clampTitle(raw: string): string {
  const flat = plainMarkdown(raw)
    .replace(/\s+/g, " ")
    .replace(/^[\s"'`“”‘’*#>-]+|[\s"'`“”‘’*.,;:!?-]+$/g, "")
    .trim();
  const words = flat.split(" ").filter(Boolean).slice(0, WORDS);
  let title = "";
  for (const word of words) {
    const next = title ? `${title} ${word}` : word;
    if (next.length > CHARS) break;
    title = next;
  }
  if (!title && words[0]) title = words[0].slice(0, CHARS);
  title = title.replace(/[\s,;:-]+$/, "");
  return title ? title[0]!.toUpperCase() + title.slice(1) : "";
}

/** Deterministic name for a message: the first words as the title, the first matching keyword family as the glyph. */
export function classify(message: string): ChannelName {
  const text = plainMarkdown(message);
  const icon = KEYWORDS.find(([pattern]) => pattern.test(text))?.[1] ?? "chat-circle";
  const title = clampTitle(text).replace(TRAILING_FILLER, "");
  return { title: title || clampTitle(text) || "New chat", icon, tone: toneFor(icon, text) };
}

const decodeUnknownJson = decodeJsonOr(Schema.Unknown, undefined);

/** Reads the model's answer: one JSON object, maybe fenced or wrapped in prose. Anything off-schema is null. */
export function parseNaming(raw: string): ChannelName | null {
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) return null;
  const value = decodeUnknownJson(match[0]);
  if (!Predicate.isObject(value)) return null;
  const { title, icon, tone } = value as Record<string, unknown>;
  if (typeof title !== "string" || !isChannelIcon(icon)) return null;
  const clamped = clampTitle(title);
  if (!clamped) return null;
  return { title: clamped, icon, tone: isChannelTone(tone) ? tone : toneFor(icon, clamped) };
}

const NAMER_SYSTEM = [
  "You name a new chat from its first message. Reply with one JSON object and nothing else:",
  `{"title": "at most ${WORDS} words and ${CHARS} characters, plain words, no quotes or trailing punctuation", "icon": "one of the icons", "tone": "one of the tones"}`,
  `Icons: ${CHANNEL_ICONS.join(", ")}.`,
  `Tones: ${CHANNEL_TONES.join(", ")}.`,
  "The title says what the chat is about, like a channel name. Use the message's language.",
].join("\n");

class NamingFailed extends Schema.TaggedError<NamingFailed, { readonly brand: unique symbol }>()("NamingFailed", {
  cause: Schema.Defect(),
}) {}

/**
 * One small structured call; any failure, timeout or off-schema answer falls back to the classifier, so naming never
 * fails and never holds up the reply. `complete` is null when the chat runs on the demo model.
 */
export const nameChannel = Effect.fn("nameChannel")(function* (
  message: string,
  complete: ((system: string, prompt: string, signal: AbortSignal) => Promise<string>) | null,
  timeoutMs: number = NAMER_TIMEOUT_MS,
) {
  const fallback = { ...classify(message), source: "fallback" as const };
  if (!complete) return fallback;
  const raw = yield* Effect.tryPromise({
    try: (signal) => complete(NAMER_SYSTEM, message.slice(0, NAMER_INPUT_CHARS), signal),
    catch: (cause) => new NamingFailed({ cause }),
  }).pipe(
    Effect.timeoutOption(timeoutMs),
    Effect.map(Option.getOrNull),
    Effect.orElseSucceed(() => null),
  );
  if (raw === null) return fallback;
  const parsed = parseNaming(raw);
  return parsed ? { ...parsed, source: "model" as const } : fallback;
});
