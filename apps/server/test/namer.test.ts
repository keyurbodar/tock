import * as Effect from "effect/Effect";
import { describe, expect, it } from "vitest";
import { CHANNEL_ICONS, CHANNEL_TONES } from "@kiko/protocol";
import { CHARS as TITLE_CHARS, WORDS as TITLE_WORDS } from "../src/channels/namer.js";
import { clampTitle, classify, nameChannel, parseNaming } from "../src/channels/namer.js";
import { chatModelSpec, DEFAULT_MODEL, defaultModelSpec } from "../src/runtime/model-spec.js";

const WORDS = TITLE_WORDS;
const CHARS = TITLE_CHARS;

describe("channel namer", () => {
  it("clamps titles to the word and character limits at a word boundary", () => {
    const title = clampTitle('"Plan the quarterly offsite budget review for the whole team."');
    expect(title.split(" ").length).toBeLessThanOrEqual(WORDS);
    expect(title.length).toBeLessThanOrEqual(CHARS);
    expect(title).toBe("Plan the quarterly offsite");
    expect(clampTitle("Supercalifragilisticexpialidocious-and-then-some-more")).toHaveLength(CHARS);
    expect(clampTitle("**fix** the `login` loop!")).toBe("Fix the login loop");
  });

  it("parses a fenced or wrapped JSON answer and rejects anything off the catalog", () => {
    expect(parseNaming('Sure:\n```json\n{"title":"Tokyo rainy trip","icon":"airplane-tilt","tone":"slate"}\n```')).toEqual({ title: "Tokyo rainy trip", icon: "airplane-tilt", tone: "slate" });
    expect(parseNaming('{"title":"Way too many words in this channel title here","icon":"code","tone":"sky"}')?.title.split(" ").length).toBeLessThanOrEqual(WORDS);
    expect(parseNaming('{"title":"Thing","icon":"not-an-icon","tone":"sky"}')).toBeNull();
    expect(parseNaming('{"title":"","icon":"code"}')).toBeNull();
    expect(parseNaming("no json here")).toBeNull();
    const toneless = parseNaming('{"title":"Fix the bug","icon":"bug","tone":"neon"}');
    expect(toneless && (CHANNEL_TONES as readonly string[]).includes(toneless.tone)).toBe(true);
  });

  it("falls back to the keyword classifier and the first words", async () => {
    const named = classify("There's a crash when I log in on Safari, can you look?");
    expect(named.icon).toBe("bug");
    expect(named.title).toBe("There's a crash");
    expect(classify("Book me a flight to Lisbon for the design conference").title).toBe("Book me a flight");
    expect(classify("hi").icon).toBe("chat-circle");
    expect((CHANNEL_ICONS as readonly string[]).includes(classify("Book me a flight to Lisbon").icon)).toBe(true);
    expect(classify("Book me a flight to Lisbon").icon).toBe("airplane-tilt");
    expect(await Effect.runPromise(nameChannel("Book me a flight to Lisbon", null))).toMatchObject({ icon: "airplane-tilt", source: "fallback" });
    expect(await Effect.runPromise(nameChannel("Book me a flight", async () => { throw new Error("down"); }))).toMatchObject({ source: "fallback" });
    expect(await Effect.runPromise(nameChannel("Book me a flight", async () => "garbage"))).toMatchObject({ source: "fallback" });
    expect(await Effect.runPromise(nameChannel("Book me a flight", (_s, _p, signal) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted")))), 5))).toMatchObject({ source: "fallback" });
    expect(await Effect.runPromise(nameChannel("Book me a flight", async () => '{"title":"Lisbon flight","icon":"airplane-tilt","tone":"slate"}'))).toEqual({ title: "Lisbon flight", icon: "airplane-tilt", tone: "slate", source: "model" });
  });
});

describe("model resolution", () => {
  const prod = {};
  const dev = { DEV_ALLOW_ANON: "1" };
  it("never routes production to the demo model", () => {
    expect(defaultModelSpec(prod)).toBe(DEFAULT_MODEL);
    expect(chatModelSpec(prod, "kiko/demo")).toBe(DEFAULT_MODEL);
    expect(chatModelSpec({ TOCK_MODEL: "kiko/demo" }, null)).toBe(DEFAULT_MODEL);
    expect(chatModelSpec({ TOCK_MODEL: "kiko/demo" }, "kiko/demo")).toBe(DEFAULT_MODEL);
    expect(chatModelSpec({ DEV_ALLOW_ANON: "0" }, "kiko/demo")).toBe(DEFAULT_MODEL);
  });
  it("takes TOCK_MODEL, then the owner's pick", () => {
    expect(defaultModelSpec({ TOCK_MODEL: "anthropic/claude-x" })).toBe("anthropic/claude-x");
    expect(chatModelSpec({ TOCK_MODEL: "anthropic/claude-x" }, "openai/gpt-y")).toBe("openai/gpt-y");
    expect(chatModelSpec(prod, "not a spec")).toBe(DEFAULT_MODEL);
  });
  it("keeps the scripted demo in dev unless TOCK_MODEL names a real model", () => {
    expect(defaultModelSpec(dev)).toBe("kiko/demo");
    expect(defaultModelSpec({ ...dev, TOCK_MODEL: DEFAULT_MODEL })).toBe(DEFAULT_MODEL);
    expect(chatModelSpec(dev, "kiko/demo")).toBe("kiko/demo");
  });
});
