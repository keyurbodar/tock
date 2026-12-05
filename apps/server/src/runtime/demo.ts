import { formatMention, parseMentions } from "@tock/protocol";
import { assistantCitationsToPlainText } from "@tock/client/shared/assistantCitations";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxThinking,
  fauxToolCall,
  type FauxResponseFactory,
  type Message,
  type MutableModels,
} from "@earendil-works/pi-ai"

export { DEMO_MODEL } from "./models.js"

const textOf = (message: Message | undefined): string => {
  if (!message || message.role !== "user") return ""
  if (typeof message.content === "string") return message.content
  return message.content.map((block) => (block.type === "text" ? block.text : "")).join(" ")
}

const REPLY = `Here's what I found, and the change is small.

The token refresh races the request that triggered it, so the old token gets read twice. I moved the read **after** the refresh resolves and added a test for the overlap.

\`\`\`ts
export async function withFreshToken<T>(run: (token: string) => Promise<T>) {
  const token = await refreshIfStale()
  return run(token)
}
\`\`\`

- 214 tests pass
- The branch is pushed as \`fix/login-loop\`

Want me to open the pull request?`

const LONG = `Here's the whole module.\n\n\`\`\`ts\n${Array.from({ length: 30 }, (_, i) => `export const step${i} = (input: string) => input.trim().toLowerCase().replace(/\\s+/g, "-").padEnd(${i + 40}, ".") // a deliberately long line so the block scrolls sideways`).join("\n")}\n\`\`\``

const FORMATS = `Every format, in one reply.

~~Struck out~~ and **bold** with a [dotted link](https://example.com).

> A quoted line
> that keeps going

---

3. three
4. four

- parent
  - nested child
- second

- [x] done task
- [ ] open task

| Name | Count |
| :--- | ---: |
| Apples | 3 |
| Pears | 12 |

> [!NOTE]
> Notes carry context worth knowing.

> [!WARNING]
> Warnings flag something risky.

<details><summary>More detail</summary>

The body stays folded until you open it.

</details>

\`★ Insight ─────────────────────────────────────\`
Insights explain why the code is shaped this way.
\`─────────────────────────────────────────────────\``

const STORY = [REPLY, REPLY.replace("Here's what I found, and the change is small.", "One more pass, on the retry path."), REPLY.replace("Here's what I found, and the change is small.", "And the last one, on logout.")].join("\n\n")

/** One paragraph long enough to fold behind Show more. */
/** A deep tool run, for the work-log journeys: a long thought before each of eight codemode passes, as a real model writes them. */
const DEEP_THOUGHTS = [
  "The user wants a deep codemode job, proving capability. Let me design something genuinely non-trivial: pull a month of stories, rank them, and check the ranking against a second source before I report anything.",
  "1000 hits, sorted by points descending (relevance default?). Actually the default search returns sorted by relevance, so I need the date-sorted endpoint and my own ranking pass over the raw points.",
  "A month with points>10 has 5099 stories, and the API returns only the top 1000 sorted by points (min 10), so I have to window by week and merge the windows myself.",
  "Subrequest budget: 35 max per codemode call. So batch across calls: 35 subrequests per call, I can do four weeks in two calls if each week fits in seventeen pages.",
  "Week one came back with 1212 stories; the second page repeats the last three of the first, so pagination overlaps by a few items and I should dedupe by id before counting.",
  "Dedupe left 1203 unique stories for week one. The points distribution is long-tailed: the median is 14 and the top one percent carries a third of all points, so a mean would mislead.",
  "Cross-checking the top 20 against the front-page archive: 18 of 20 appear, the two misses were flagged and removed, which explains the gap rather than a ranking bug.",
  "Everything lines up. I'll write the summary: the method, the four weekly windows, the dedupe, the cross-check and the two flagged stories, with the numbers that matter.",
]
const CITABLE = `The retry path waits for the token refresh to resolve before it sends the request again.

That ordering is the whole fix: with the read after the refresh, two overlapping requests can never observe the stale token, which is what made the login loop possible.`

const SPRAWL = Array.from({ length: 24 }, (_, i) => `Point ${i + 1}: the retry path waits for the token refresh before it sends the request again, so nothing races the login.`).join(" ")

const scripted: FauxResponseFactory = (context) => {
  const lastUser = context.messages.findLastIndex((m) => m.role === "user")
  const asked = textOf(context.messages[lastUser]).trim()
  if (/fail once/i.test(asked) && context.messages.filter((m) => m.role === "user" && textOf(m).trim() === asked).length < 2)
    return fauxAssistantMessage([], { stopReason: "error", errorMessage: "The request was rejected (invalid_request_error)." })
  if (/fail once/i.test(asked)) return fauxAssistantMessage(fauxText("Back on track: this time the model answered."))
  const done = new Set(context.messages.slice(lastUser + 1).flatMap((m) => (m.role === "toolResult" ? [m.toolName] : [])))
  // Generative surfaces (show_surface) for the interactive card and chart journeys.
  if (/show me a card|meal plan/i.test(asked)) {
    return done.has("show_surface")
      ? fauxAssistantMessage(fauxText("A two-day start at about 2,400 calories; Add sends the shopping list to me."))
      : fauxAssistantMessage(
          [
            fauxToolCall("show_surface", {
              id: "meals",
              title: "Two days of high-protein meals",
              layout: [
                {
                  type: "Stats",
                  items: [
                    { label: "Daily target", value: "2,400 kcal" },
                    { label: "Protein", value: "165 g", tone: "good" },
                    { label: "Prep time", value: "25 min" },
                  ],
                },
                {
                  type: "List",
                  title: "Meals",
                  items: [
                    { label: "Chicken rice bowl with greens", value: "620 kcal", detail: "52g protein", tag: "Day 1", tone: "good" },
                    { label: "Salmon, potatoes and broccoli", value: "740 kcal", detail: "48g protein", tag: "Day 1" },
                    { label: "Turkey and hummus wrap", value: "540 kcal", detail: "42g protein", tag: "Day 2" },
                  ],
                },
                {
                  type: "Actions",
                  items: [{ label: "Add to grocery list", emphasis: "primary", action: { say: "Add these ingredients to my grocery list" } }],
                },
              ],
            }),
          ],
          { stopReason: "toolUse" },
        )
  }
  if (/show me a dashboard/i.test(asked)) {
    return done.has("show_surface")
      ? fauxAssistantMessage(fauxText("Latency overview rendered natively."))
      : fauxAssistantMessage(
          [
            fauxToolCall("show_surface", {
              id: "latency-dashboard",
              title: "Latency overview",
              layout: [
                {
                  type: "Stats",
                  items: [
                    { label: "p50", value: "42 ms", tone: "good" },
                    { label: "p95", value: "118 ms", tone: "warn" },
                    { label: "Error rate", value: "0.12%", tone: "good" },
                  ],
                },
                {
                  type: "Chart",
                  title: "Request latency (ms)",
                  variant: "line",
                  unit: "ms",
                  labels: ["00:00", "04:00", "08:00", "12:00", "16:00", "20:00"],
                  series: [
                    { name: "p50", values: [38, 41, 45, 44, 40, 42] },
                    { name: "p95", values: [98, 112, 134, 128, 115, 118] },
                  ],
                },
              ],
            }),
          ],
          { stopReason: "toolUse" },
        )
  }
  if (/draw a diagram/i.test(asked)) return fauxAssistantMessage(fauxText("Here's the login flow.\n\n```mermaid\nflowchart LR\n  A[Open app] --> B{Token fresh?}\n  B -- yes --> C[Load chats]\n  B -- no --> D[Refresh token] --> C\n```\n\nThe refresh now finishes before the read."))
  // Tool cards (plan, secret, feedback, routine, reminder) for the cards journeys.
  const cards: [RegExp, string, Parameters<typeof fauxToolCall>[1], string][] = [
    [/propose a plan/i, "propose_plan", { title: "Fix the login loop", steps: ["Reproduce the loop on a fresh session", "Move the token read after the refresh resolves", "Add a test for the overlap", "Push fix/login-loop and open a draft PR"], notes: "About 20 minutes; nothing touches production." }, "Here's the plan. Say go and I'll start."],
    [/need my api key/i, "request_secret", { name: "WEATHER_API_KEY", purpose: "Your weather API key, so I can fetch forecasts", origin: "https://api.weather.example" }, "Thanks, I'll use it for forecasts from now on."],
    [/rate my work/i, "request_feedback", { question: "Was the release note clear enough to send as is?" }, "Noted, thanks."],
    [/set up a routine/i, "routine_upsert", { name: "Morning forecast", schedule: "86400", scheduleType: "interval", prompt: "Check the Tokyo forecast and tell me if it will rain." }, "Done: every morning I'll check the forecast."],
    [/check back later/i, "schedule_followup", { delaySeconds: 7200, note: "see if the deploy finished" }, "I'll look again in two hours."],
  ]
  for (const [cue, tool, args, closing] of cards)
    if (cue.test(asked)) return done.has(tool) ? fauxAssistantMessage(fauxText(closing)) : fauxAssistantMessage([fauxToolCall(tool, args)], { stopReason: "toolUse" })
  // Turn-fold journeys (t3code#47146): a real answer that must stay visible outside the collapsed "Worked for" fold.
  if (/ask with context/i.test(asked)) {
    const picked = context.messages.slice(lastUser + 1).find((m) => m.role === "toolResult" && m.toolName === "ask_owner")
    if (!picked)
      return fauxAssistantMessage([
        fauxText("Two branches touch the same token refresh: fix/login-loop and release/2.4. The release branch reads the token before the refresh resolves, so it would carry the same race into production if I based the fix on it."),
        fauxToolCall("ask_owner", { kind: "question", question: "Which branch should I base the fix on?", options: ["main", "release/2.4"] }),
      ], { stopReason: "toolUse" })
    return fauxAssistantMessage(fauxText("Based on main. The refresh now finishes before the read."))
  }
  if (/triage the review bots/i.test(asked)) {
    if (!done.has("memory_search"))
      return fauxAssistantMessage([
        fauxText("### Verdict: Approve\n\nScore: 9.5 / 10\n\nClean minimal fix that solves the libatomic packaging across install paths without leaking LD_LIBRARY_PATH into the user's shell. Two nits, neither blocking."),
        fauxToolCall("memory_search", { query: "review bots verdict" }),
      ], { stopReason: "toolUse" })
    return fauxAssistantMessage(fauxText("The review above is complete: Approve, 9.5 / 10."))
  }
  if (/ship the batch of prs/i.test(asked)) {
    if (!done.has("schedule_followup"))
      return fauxAssistantMessage([
        fauxText("Closed #25391, #24213, and #16016 as fixed, plus #16252 since it no longer occurs, each with a reason comment; #25623 was already closed, and #25632 is now updated with main merged in at 0a511f7."),
        fauxToolCall("schedule_followup", { delaySeconds: 7200, note: "check #25632 checks" }),
      ], { stopReason: "toolUse" })
    return fauxAssistantMessage(fauxText("Watching #25632. I'll continue when checks arrive."))
  }
  const answered = context.messages.slice(lastUser + 1).find((m) => m.role === "toolResult" && m.toolName === "ask_owner")
  // Tool-call journeys for the work-log audit: a tool that throws, three tools at once with one long output, an approval
  // in the middle of a run, and a provider error after work has started.
  if (/flaky job/i.test(asked)) {
    const ran = context.messages.slice(lastUser + 1).filter((m) => m.role === "toolResult").length
    if (ran === 0) return fauxAssistantMessage([fauxThinking("First I'll probe the endpoint; it may not exist yet."), fauxToolCall("codemode", { description: "Probe the endpoint", code: "throw new Error('404 from /v2/stories: endpoint not found')" })], { stopReason: "toolUse" })
    if (ran === 1) return fauxAssistantMessage([fauxThinking("The probe failed, so I'll read memory twice and dump the raw log in parallel."), fauxToolCall("memory_search", { query: "stories endpoint" }), fauxToolCall("memory_search", { query: "ranking notes" }), fauxToolCall("codemode", { description: "Dump the raw log", code: "return Array.from({ length: 200 }, (_, i) => 'line ' + (i + 1) + ': https://example.com/item/' + i + ' fetched in ' + (i % 7) + 'ms').join('\\n')" })], { stopReason: "toolUse" })
    if (/provider error/i.test(asked)) return fauxAssistantMessage([], { stopReason: "error", errorMessage: "The provider returned an overloaded error (529) mid-run." })
    return fauxAssistantMessage(fauxText("Done: the probe failed (no /v2 endpoint), memory had two notes, and the raw log is in the work log."))
  }
  if (/approval mid job/i.test(asked)) {
    const ran = context.messages.slice(lastUser + 1).filter((m) => m.role === "toolResult").length
    if (ran === 0) return fauxAssistantMessage([fauxThinking("I'll stage the change before asking to ship it."), fauxToolCall("codemode", { description: "Stage the change", code: "return 'staged'" })], { stopReason: "toolUse" })
    if (!answered) return fauxAssistantMessage([fauxToolCall("ask_owner", { kind: "approval", question: "Ship the staged change?", summary: "Publishes the staged change to production." })], { stopReason: "toolUse" })
    return fauxAssistantMessage(fauxText("Shipped after your approval."))
  }
  // The work-log parity journey: narration, then a burst of tools, four times over with a thought before each burst, the
  // shape of a t3code agent run (Keyur's reference recording).
  if (/investigate the model picker/i.test(asked)) {
    const ran = context.messages.slice(lastUser + 1).filter((m) => m.role === "toolResult").length;
    const bursts: [string, string, ReturnType<typeof fauxToolCall>[]][] = [
      ["I'll investigate. First, let me find the codebase and the model picker code.", "The picker isn't listing models, only a Default option. I'll look at the source before guessing.", [fauxToolCall("codemode", { description: "List the workspace", code: "return ['apps', 'packages', 'scripts'].join('\\n')" })]],
      ["Found the app. Now let me check what the provider advertises in its session response.", "The provider should send a model catalog; if it does, the client drops it somewhere.", [fauxToolCall("codemode", { description: "Probe the provider handshake", code: "return JSON.stringify({ models: 56, category: 'model' })" }), fauxToolCall("memory_search", { query: "model picker" }), fauxToolCall("memory_search", { query: "provider catalog" })]],
      ["The response was cut off. Let me re-run and read the schema it decodes into.", "If the schema has a strict category union, an unknown value could drop the whole option.", [fauxToolCall("codemode", { description: "Re-run the handshake", code: "return 'category: model'" }), fauxToolCall("file_read", { id: "schema" })]],
      ["The schema allows it. Let me check how the options are flattened, and save a note.", "Decoding looks fine, so the loss is after it, in how the choices are flattened.", [fauxToolCall("codemode", { description: "Trace flattenSelectChoices", code: "return Array.from({ length: 120 }, (_, i) => 'choice ' + i).join('\\n')" }), fauxToolCall("codemode", { description: "Count the flattened choices", code: "return 120" }), fauxToolCall("file_write", { name: "picker-notes.md", content: "Choices flatten to 120 entries; Default is the first." })]],
    ];
    if (ran >= 9) return fauxAssistantMessage(fauxText("Decoding is fine and the provider does advertise models. The picker drops them when it flattens the choices: it keeps only the first group, which is Default. The fix is to flatten every group."));
    const index = ran === 0 ? 0 : ran === 1 ? 1 : ran === 4 ? 2 : 3;
    const [narration, thought, calls] = bursts[index]!;
    return fauxAssistantMessage([fauxText(narration), fauxThinking(thought), ...calls], { stopReason: "toolUse" });
  }
  if (/deep job/i.test(asked)) {
    const ran = context.messages.slice(lastUser + 1).filter((m) => m.role === "toolResult").length
    if (ran >= DEEP_THOUGHTS.length) return fauxAssistantMessage(fauxText("Done: four weekly windows, 4,812 unique stories after dedupe, and the top 20 check out against the front page."))
    return fauxAssistantMessage([fauxThinking([DEEP_THOUGHTS[ran]!, ...DEEP_THOUGHTS.filter((_, i) => i !== ran).slice(0, 3)].join(" ")), fauxToolCall("codemode", { description: ["Plan the ranking", "Fetch the date-sorted stories", "Window the month by week", "Batch the subrequests", "Fetch week one", "Dedupe and rank week one", "Cross-check the front page", "Write the summary"][ran] ?? "Run the next pass", code: "return " + JSON.stringify("pass " + (ran + 1) + " done") })], { stopReason: "toolUse" })
  }
  if (/long job/i.test(asked)) {
    const ran = context.messages.slice(lastUser + 1).filter((m) => m.role === "toolResult").length
    if (ran >= 30) return fauxAssistantMessage(fauxText("The long job finished: 30 steps, nothing failed."))
    if (ran === 0)
      return fauxAssistantMessage([
        fauxThinking("A long job: I'll work through it in batches and dump the full log once so you can scroll it."),
        fauxToolCall("codemode", { code: "return Array.from({ length: 160 }, (_, i) => `line ${i + 1}: processed shard ${i}`).join(\"\\n\")" }),
        fauxToolCall("file_write", { name: "probe2.mjs", content: "export const probe = 2" }),
        fauxToolCall("memory_search", { query: "long job batch 1" }),
      ], { stopReason: "toolUse" })
    return fauxAssistantMessage([0, 1, 2].map((n) => fauxToolCall("memory_search", { query: `long job batch ${ran + n}` })), { stopReason: "toolUse" })
  }
  const mentioned = parseMentions(asked)
  if (mentioned.length > 0 && !done.size) {
    const first = formatMention(mentioned[0]!.kind, mentioned[0]!.value)
    return fauxAssistantMessage(fauxText("On it. I’ll start with " + first + (mentioned.length > 1 ? " and come back to the rest." : ".") + " Notes are in `memory.sql`."))
  }
  const approval = /approve/i.test(asked)
  const question = /question|choose/i.test(asked)
  if (!done.size && /two questions/i.test(asked))
    return fauxAssistantMessage([
      fauxToolCall("ask_owner", {
        kind: "question",
        question: "A couple of choices before I start",
        questions: [
          { question: "Which branch should I base the fix on?", options: ["main", "release/2.4", "fix/login-loop"] },
          { question: "Should I open a pull request when it passes?", options: ["Yes, open it", "No, just push"] },
        ],
      }),
    ], { stopReason: "toolUse" })
  if (!done.size && (approval || question))
    return fauxAssistantMessage([
      fauxThinking(approval ? "This touches production, so I want the owner's go-ahead before I run anything." : "There are two reasonable ways to do this; the owner should pick."),
      approval
        ? fauxToolCall("ask_owner", { kind: "approval", question: "Deploy the fix to production?", summary: "Ships fix/login-loop to the tock worker; takes about a minute and can be rolled back." })
        : fauxToolCall("ask_owner", { kind: "question", question: "Which branch should I base the fix on?", options: ["main", "release/2.4", "fix/login-loop"] }),
    ], { stopReason: "toolUse" })
  const decision = answered ? /answer\\?":\\?"(Approve|Deny)/.exec(JSON.stringify(answered.content))?.[1] : undefined
  if (decision === "Deny")
    return fauxAssistantMessage(fauxText("Understood, I won't deploy. The branch stays as it is, ready whenever you want to ship it."))
  if (decision === "Approve" && /deploy/i.test(asked))
    return fauxAssistantMessage(fauxText("Deployed fix/login-loop to the tock worker. It went live in 52 seconds, health checks pass, and the previous version is kept for a one-step rollback."))
  const quoted = /^> \[((?:\\.|[^\]\\\n])*)\]\(tock-quote:[^)\s]+\)\s*([\s\S]*)$/.exec(asked)
  if (!done.size && quoted) return fauxAssistantMessage(fauxText(`On “${quoted[1]!.replace(/\\([\\[\]])/g, "$1")}”: ${quoted[2] || "noted"}. Got it, I'll work from that line.`))
  if (!done.size) {
    // A short, quotable answer for the citation journeys: select a sentence, Cite, and the composer carries the chip.
    if (/cite me/i.test(asked)) return fauxAssistantMessage(fauxText(CITABLE))
    if (asked.startsWith("Show a long code block")) return fauxAssistantMessage(fauxText(LONG))
    if (asked.startsWith("Show every markdown format")) return fauxAssistantMessage(fauxText(FORMATS))
    if (asked.startsWith("Stream a long answer")) return fauxAssistantMessage(fauxText(STORY))
    if (asked.startsWith("Write one long paragraph")) return fauxAssistantMessage(fauxText(SPRAWL))
    if (asked.startsWith("Send the files back")) {
      const files = asked.match(/\[[^\]\n]+\]\(tock-file:[\w-]+\)/g) ?? []
      return fauxAssistantMessage(fauxText(files.length ? `Here they are, cleaned up and ready.\n\n${files.join("\n")}\n\nI also tidied ${files[0]} while I was there. Shout if any of them needs another pass.` : "There were no files to send back."))
    }
    if (asked.length < 12) return fauxAssistantMessage(fauxText(`On it. Tell me a little more about ${asked ? `"${asked}"` : "what you need"} and I'll start.`))
    return fauxAssistantMessage([
      fauxThinking(`Reading the request: ${assistantCitationsToPlainText(asked).slice(0, 120)}. I'll check what I already know first, then test the idea in the sandbox before I answer, so the reply rests on something I ran rather than a guess.`),
      fauxToolCall("memory_search", { query: assistantCitationsToPlainText(asked).slice(0, 80) }),
    ], { stopReason: "toolUse" })
  }
  if (!done.has("codemode"))
    return fauxAssistantMessage([
      fauxThinking("Memory came back with the earlier notes. Checking the timing in the sandbox before I change anything, the slowest run is the one that matters."),
      fauxToolCall("codemode", { code: "const runs = [120, 140, 95, 210]\nreturn { slowest: Math.max(...runs), mean: runs.reduce((a, b) => a + b) / runs.length }" }),
    ], { stopReason: "toolUse" })
  if (!done.has("suggest_followups"))
    return fauxAssistantMessage(
      [
        fauxToolCall("suggest_followups", {
          suggestions: /weather/i.test(asked)
            ? [
                { emoji: "🌦️", label: "Pack for the rain", prompt: "Make me a packing list for three rainy days in Tokyo, light enough for one carry-on." },
                { emoji: "🗓️", label: "Weekend forecast", prompt: "Check the Tokyo forecast for Saturday and Sunday and tell me which day is better for walking." },
              ]
            : [
                { emoji: "🔀", label: "Open the pull request", prompt: "Open a pull request for fix/login-loop with a short summary of the race and the new test." },
                { emoji: "🧪", label: "Run the flaky suite", prompt: "Run the auth test suite 20 times in the sandbox and tell me if the overlap test ever fails." },
                { emoji: "📝", label: "Write release notes", prompt: "Draft a two-line release note for the login loop fix that a non-engineer understands." },
              ],
        }),
      ],
      { stopReason: "toolUse" },
    )
  return fauxAssistantMessage(fauxText(REPLY))
}

export function installDemoModel(models: MutableModels): void {
  const faux = fauxProvider({
    provider: "tock",
    models: [{ id: "demo", name: "Tock demo", reasoning: true, input: ["text", "image"], contextWindow: 200_000, maxTokens: 8_000 }],
    tokensPerSecond: 90,
    tokenSize: { min: 2, max: 5 },
  })
  const rearm: FauxResponseFactory = (...args) => {
    faux.appendResponses([rearm])
    return scripted(...args)
  }
  faux.setResponses([rearm])
  models.setProvider(faux.provider)
}
