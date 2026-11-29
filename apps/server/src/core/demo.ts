import { formatMention, parseMentions } from "@tock/protocol";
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

export const DEMO_MODEL = "tock/demo"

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
| Pears | 12 |`

const STORY = [REPLY, REPLY.replace("Here's what I found, and the change is small.", "One more pass, on the retry path."), REPLY.replace("Here's what I found, and the change is small.", "And the last one, on logout.")].join("\n\n")

/** One paragraph long enough to fold behind Show more. */
const SPRAWL = Array.from({ length: 24 }, (_, i) => `Point ${i + 1}: the retry path waits for the token refresh before it sends the request again, so nothing races the login.`).join(" ")

const scripted: FauxResponseFactory = (context) => {
  const lastUser = context.messages.findLastIndex((m) => m.role === "user")
  const asked = textOf(context.messages[lastUser]).trim()
  if (/fail once/i.test(asked) && context.messages.filter((m) => m.role === "user" && textOf(m).trim() === asked).length < 2)
    return fauxAssistantMessage([], { stopReason: "error", errorMessage: "The request was rejected (invalid_request_error)." })
  if (/fail once/i.test(asked)) return fauxAssistantMessage(fauxText("Back on track: this time the model answered."))
  // Generative UI (json-render): a reply that is prose and a spec fence, for the genui journeys.
  if (/meal plan|show me a card/i.test(asked)) return fauxAssistantMessage(fauxText("Here's a two-day start, built for high protein at about 2,400 calories.\n\n```spec\n{\"op\":\"add\",\"path\":\"/root\",\"value\":\"main\"}\n{\"op\":\"add\",\"path\":\"/elements/main\",\"value\":{\"type\":\"Stack\",\"props\":{\"gap\":\"md\"},\"children\":[\"metrics\",\"tabs\",\"mon\",\"tue\",\"actions\"]}}\n{\"op\":\"add\",\"path\":\"/elements/metrics\",\"value\":{\"type\":\"Grid\",\"props\":{\"columns\":3},\"children\":[\"m1\",\"m2\",\"m3\"]}}\n{\"op\":\"add\",\"path\":\"/elements/m1\",\"value\":{\"type\":\"Metric\",\"props\":{\"label\":\"Calories\",\"value\":\"~2,400\"},\"children\":[]}}\n{\"op\":\"add\",\"path\":\"/elements/m2\",\"value\":{\"type\":\"Metric\",\"props\":{\"label\":\"Protein\",\"value\":\"~180\",\"unit\":\"g\"},\"children\":[]}}\n{\"op\":\"add\",\"path\":\"/elements/m3\",\"value\":{\"type\":\"Metric\",\"props\":{\"label\":\"Cook time\",\"value\":\"~20\",\"unit\":\"min\"},\"children\":[]}}\n{\"op\":\"add\",\"path\":\"/state/day\",\"value\":\"mon\"}\n{\"op\":\"add\",\"path\":\"/elements/tabs\",\"value\":{\"type\":\"Tabs\",\"props\":{\"tabs\":[{\"value\":\"mon\",\"label\":\"Monday\"},{\"value\":\"tue\",\"label\":\"Tuesday\"}],\"value\":{\"$bindState\":\"/day\"}},\"children\":[]}}\n{\"op\":\"add\",\"path\":\"/elements/mon\",\"value\":{\"type\":\"Card\",\"props\":{\"title\":\"Monday\",\"aside\":\"Prep day\"},\"visible\":{\"$state\":\"/day\",\"eq\":\"mon\"},\"children\":[\"mon-kv\"]}}\n{\"op\":\"add\",\"path\":\"/elements/mon-kv\",\"value\":{\"type\":\"KeyValue\",\"props\":{\"rows\":[{\"label\":\"Breakfast\",\"value\":\"4 eggs scrambled, sourdough toast, berries\"},{\"label\":\"Lunch\",\"value\":\"Grilled chicken bowl: rice, black beans, salsa\"},{\"label\":\"Snack\",\"value\":\"Greek yogurt, honey, granola\"},{\"label\":\"Dinner\",\"value\":\"Salmon, roasted potatoes, asparagus\"}]},\"children\":[]}}\n{\"op\":\"add\",\"path\":\"/elements/tue\",\"value\":{\"type\":\"Card\",\"props\":{\"title\":\"Tuesday\",\"aside\":\"Leftovers\"},\"visible\":{\"$state\":\"/day\",\"eq\":\"tue\"},\"children\":[\"tue-kv\"]}}\n{\"op\":\"add\",\"path\":\"/elements/tue-kv\",\"value\":{\"type\":\"KeyValue\",\"props\":{\"rows\":[{\"label\":\"Breakfast\",\"value\":\"Protein oats: oats, whey, banana\"},{\"label\":\"Lunch\",\"value\":\"Chicken bowl (prepped Monday)\"},{\"label\":\"Snack\",\"value\":\"Beef jerky, apple\"},{\"label\":\"Dinner\",\"value\":\"Lean beef tacos, cabbage slaw\"}]},\"children\":[]}}\n{\"op\":\"add\",\"path\":\"/elements/actions\",\"value\":{\"type\":\"Stack\",\"props\":{\"direction\":\"horizontal\",\"gap\":\"sm\"},\"children\":[\"b1\",\"b2\"]}}\n{\"op\":\"add\",\"path\":\"/elements/b1\",\"value\":{\"type\":\"Button\",\"props\":{\"label\":\"Grocery list\",\"icon\":\"arrow\"},\"on\":{\"press\":{\"action\":\"send\",\"params\":{\"text\":\"Make the grocery list for this plan\"}}},\"children\":[]}}\n{\"op\":\"add\",\"path\":\"/elements/b2\",\"value\":{\"type\":\"Button\",\"props\":{\"label\":\"Make it leaner\",\"icon\":\"arrow\"},\"on\":{\"press\":{\"action\":\"send\",\"params\":{\"text\":\"Make this plan leaner\"}}},\"children\":[]}}\n```\n\nSay if you want the rest of the week."))
  const done = new Set(context.messages.slice(lastUser + 1).flatMap((m) => (m.role === "toolResult" ? [m.toolName] : [])))
  if (/dither it/i.test(asked)) return fauxAssistantMessage(fauxText("Dithered, as asked.\n\n```spec\n{\"op\":\"add\",\"path\":\"/root\",\"value\":\"main\"}\n{\"op\":\"add\",\"path\":\"/elements/main\",\"value\":{\"type\":\"Stack\",\"props\":{\"gap\":\"md\"},\"children\":[\"card\",\"card2\"]}}\n{\"op\":\"add\",\"path\":\"/elements/card\",\"value\":{\"type\":\"Card\",\"props\":{\"title\":\"Traffic\",\"subtitle\":\"Dithered, like dither-kit\",\"aside\":\"7 days\",\"accent\":\"cyan\",\"dither\":true},\"children\":[\"line\",\"bars\"]}}\n{\"op\":\"add\",\"path\":\"/elements/line\",\"value\":{\"type\":\"LineChart\",\"props\":{\"labels\":[\"Mon\",\"Tue\",\"Wed\",\"Thu\",\"Fri\",\"Sat\",\"Sun\"],\"series\":[{\"name\":\"Visits\",\"values\":[220,310,260,420,480,390,560]}],\"fill\":\"dither\",\"bloom\":true},\"children\":[]}}\n{\"op\":\"add\",\"path\":\"/elements/bars\",\"value\":{\"type\":\"BarChart\",\"props\":{\"data\":[{\"label\":\"Web\",\"value\":42},{\"label\":\"iOS\",\"value\":31},{\"label\":\"Android\",\"value\":27},{\"label\":\"API\",\"value\":12}],\"unit\":\"k\",\"colorful\":true,\"fill\":\"dither\",\"bloom\":true},\"children\":[]}}\n{\"op\":\"add\",\"path\":\"/elements/card2\",\"value\":{\"type\":\"Card\",\"props\":{\"title\":\"Hatched and dotted\",\"accent\":\"fuchsia\"},\"children\":[\"b2\",\"b3\"]}}\n{\"op\":\"add\",\"path\":\"/elements/b2\",\"value\":{\"type\":\"BarChart\",\"props\":{\"data\":[{\"label\":\"Q1\",\"value\":30},{\"label\":\"Q2\",\"value\":45},{\"label\":\"Q3\",\"value\":38},{\"label\":\"Q4\",\"value\":60}],\"fill\":\"hatched\"},\"children\":[]}}\n{\"op\":\"add\",\"path\":\"/elements/b3\",\"value\":{\"type\":\"BarChart\",\"props\":{\"data\":[{\"label\":\"Alpha\",\"value\":70},{\"label\":\"Beta\",\"value\":52},{\"label\":\"Gamma\",\"value\":33}],\"fill\":\"dotted\",\"horizontal\":true,\"colorful\":true},\"children\":[]}}\n```"))
  if (/show me a dashboard/i.test(asked)) return fauxAssistantMessage(fauxText("Here's the dashboard.\n\n```spec\n{\"op\":\"add\",\"path\":\"/root\",\"value\":\"main\"}\n{\"op\":\"add\",\"path\":\"/elements/main\",\"value\":{\"type\":\"Stack\",\"props\":{\"gap\":\"md\"},\"children\":[\"kpis\",\"card\",\"cmp\",\"pick\",\"vis\"]}}\n{\"op\":\"add\",\"path\":\"/elements/kpis\",\"value\":{\"type\":\"Grid\",\"props\":{\"columns\":3},\"children\":[\"k1\",\"k2\",\"k3\"]}}\n{\"op\":\"add\",\"path\":\"/elements/k1\",\"value\":{\"type\":\"Metric\",\"props\":{\"label\":\"Revenue\",\"value\":\"$48.2k\",\"delta\":\"+12% vs last month\",\"trend\":\"up\",\"accent\":\"emerald\",\"spark\":[12,18,15,22,28,26,34]},\"children\":[]}}\n{\"op\":\"add\",\"path\":\"/elements/k2\",\"value\":{\"type\":\"Metric\",\"props\":{\"label\":\"Active users\",\"value\":\"3,912\",\"delta\":\"+4%\",\"trend\":\"up\",\"accent\":\"cyan\",\"spark\":[30,31,33,32,36,38,39]},\"children\":[]}}\n{\"op\":\"add\",\"path\":\"/elements/k3\",\"value\":{\"type\":\"Metric\",\"props\":{\"label\":\"Churn\",\"value\":\"2.1\",\"unit\":\"%\",\"delta\":\"-0.4 pt\",\"trend\":\"down\",\"accent\":\"rose\",\"spark\":[3,2.8,2.6,2.7,2.4,2.2,2.1]},\"children\":[]}}\n{\"op\":\"add\",\"path\":\"/state/view\",\"value\":\"week\"}\n{\"op\":\"add\",\"path\":\"/state/goal\",\"value\":60}\n{\"op\":\"add\",\"path\":\"/elements/card\",\"value\":{\"type\":\"Card\",\"props\":{\"title\":\"Growth\",\"subtitle\":\"Drag the goal, switch the range\",\"aside\":\"Live\",\"accent\":\"violet\"},\"children\":[\"tabs\",\"line\",\"bars\",\"goal\",\"prog\",\"tog\"]}}\n{\"op\":\"add\",\"path\":\"/elements/tabs\",\"value\":{\"type\":\"Tabs\",\"props\":{\"tabs\":[{\"value\":\"week\",\"label\":\"Week\"},{\"value\":\"month\",\"label\":\"Month\"}],\"value\":{\"$bindState\":\"/view\"}},\"children\":[]}}\n{\"op\":\"add\",\"path\":\"/elements/line\",\"value\":{\"type\":\"LineChart\",\"props\":{\"labels\":[\"Mon\",\"Tue\",\"Wed\",\"Thu\",\"Fri\",\"Sat\",\"Sun\"],\"series\":[{\"name\":\"Signups\",\"values\":[120,180,150,220,260,240,310]},{\"name\":\"Trials\",\"values\":[60,90,80,110,140,120,170],\"accent\":\"cyan\"}]},\"children\":[],\"visible\":{\"$state\":\"/view\",\"eq\":\"week\"}}}\n{\"op\":\"add\",\"path\":\"/elements/bars\",\"value\":{\"type\":\"BarChart\",\"props\":{\"data\":[{\"label\":\"Jan\",\"value\":42},{\"label\":\"Feb\",\"value\":51},{\"label\":\"Mar\",\"value\":48},{\"label\":\"Apr\",\"value\":66},{\"label\":\"May\",\"value\":72},{\"label\":\"Jun\",\"value\":81}],\"unit\":\"k\",\"colorful\":true},\"children\":[],\"visible\":{\"$state\":\"/view\",\"eq\":\"month\"}}}\n{\"op\":\"add\",\"path\":\"/elements/goal\",\"value\":{\"type\":\"Slider\",\"props\":{\"label\":\"Monthly goal\",\"min\":20,\"max\":120,\"step\":5,\"value\":{\"$bindState\":\"/goal\"},\"unit\":\"k\"},\"children\":[]}}\n{\"op\":\"add\",\"path\":\"/elements/prog\",\"value\":{\"type\":\"Progress\",\"props\":{\"label\":\"Towards goal\",\"value\":48,\"max\":{\"$state\":\"/goal\"}},\"children\":[]}}\n{\"op\":\"add\",\"path\":\"/elements/tog\",\"value\":{\"type\":\"Toggle\",\"props\":{\"label\":\"Notify me at 90%\",\"checked\":{\"$bindState\":\"/notify\"}},\"children\":[]}}\n{\"op\":\"add\",\"path\":\"/elements/cmp\",\"value\":{\"type\":\"Compare\",\"props\":{\"options\":[{\"name\":\"Starter\",\"tag\":\"Solo\",\"price\":\"$9/mo\",\"pros\":[\"Fast setup\",\"1 workspace\"],\"cons\":[\"No API\"]},{\"name\":\"Pro\",\"tag\":\"Teams\",\"price\":\"$29/mo\",\"pros\":[\"Unlimited workspaces\",\"API access\",\"Priority support\"],\"cons\":[\"Annual only\"],\"pick\":true,\"accent\":\"violet\"},{\"name\":\"Scale\",\"tag\":\"Org\",\"price\":\"Talk to us\",\"pros\":[\"SSO\",\"Audit log\"],\"cons\":[\"Longer onboarding\"]}]},\"children\":[]}}\n{\"op\":\"add\",\"path\":\"/elements/pick\",\"value\":{\"type\":\"Choices\",\"props\":{\"question\":\"What next?\",\"options\":[{\"label\":\"Break down by channel\",\"description\":\"Where signups come from\",\"send\":\"Break signups down by channel\"},{\"label\":\"Forecast next month\",\"description\":\"Using the last 6 months\",\"send\":\"Forecast next month's revenue\"}]},\"children\":[]}}\n{\"op\":\"add\",\"path\":\"/elements/vis\",\"value\":{\"type\":\"Visual\",\"props\":{\"title\":\"Density explorer\",\"html\":\"<canvas id=c height=140 style='width:100%;height:140px;border-radius:12px;background:var(--card)'></canvas><div style='display:flex;gap:8px;margin-top:10px;align-items:center'><input id=s type=range min=2 max=24 value=8 style='flex:1;accent-color:var(--accent)'><button id=b style='padding:6px 12px;border-radius:999px;border:0;background:var(--accent);color:#0b0b10'>Send density</button></div><script>var c=document.getElementById('c'),s=document.getElementById('s');function draw(){var w=c.width=c.clientWidth*devicePixelRatio,h=c.height=140*devicePixelRatio,x=c.getContext('2d'),n=+s.value,cs=getComputedStyle(document.documentElement);for(var i=0;i<n;i++)for(var j=0;j<6;j++){x.fillStyle=cs.getPropertyValue('--chart-'+(1+((i+j)%8)));var r=(Math.sin(i*.7+j)+1.4)*h/40;x.beginPath();x.arc((i+.5)*w/n,(j+.5)*h/6,r,0,7);x.fill()}}s.oninput=draw;draw();document.getElementById('b').onclick=function(){tock.send('Use density '+s.value)}</script>\",\"height\":190},\"children\":[]}}\n```\n\nDrag the goal or switch the range."))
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
  const answered = context.messages.slice(lastUser + 1).find((m) => m.role === "toolResult" && m.toolName === "ask_owner")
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
  const reacted = context.messages.slice(lastUser + 1).some((m) => m.role === "toolResult" && m.toolName === "react")
  const cue = /^react with (\S+)( when I answer)?/i.exec(asked)
  if (cue) {
    if (cue[2] && !done.has("ask_owner")) return fauxAssistantMessage([fauxToolCall("ask_owner", { kind: "approval", question: "React now?" })], { stopReason: "toolUse" })
    if (!reacted) return fauxAssistantMessage([fauxToolCall("react", { emoji: cue[1]! })], { stopReason: "toolUse" })
    return fauxAssistantMessage([])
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
          { question: "Who should review it?", options: ["Ana", "Ben", "Chloe"], multiple: true },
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
  if (answered && /"answer":"Deny"/.test(JSON.stringify(answered.content)))
    return fauxAssistantMessage(fauxText("Understood, I won't deploy. The branch stays as it is, ready whenever you want to ship it."))
  const quoted = /^> \[((?:\\.|[^\]\\\n])*)\]\(tock-quote:[^)\s]+\)\s*([\s\S]*)$/.exec(asked)
  if (!done.size && quoted) return fauxAssistantMessage(fauxText(`On “${quoted[1]!.replace(/\\([\\[\]])/g, "$1")}”: ${quoted[2] || "noted"}. Got it, I'll work from that line.`))
  if (!done.size) {
    if (asked.startsWith("Show a long code block")) return fauxAssistantMessage(fauxText(LONG))
    if (asked.startsWith("Show every markdown format")) return fauxAssistantMessage(fauxText(FORMATS))
    if (asked.startsWith("Stream a long answer")) return fauxAssistantMessage(fauxText(STORY))
    if (asked.startsWith("Write one long paragraph")) return fauxAssistantMessage(fauxText(SPRAWL))
    if (asked.startsWith("Send the files back")) {
      const files = asked.match(/\[[^\]\n]+\]\(tock-file:[\w-]+\)/g) ?? []
      return fauxAssistantMessage(fauxText(files.length ? `Here they are, cleaned up and ready.\n\n${files.join("\n")}\n\nShout if any of them needs another pass.` : "There were no files to send back."))
    }
    if (asked.length < 12) return fauxAssistantMessage(fauxText(`On it. Tell me a little more about ${asked ? `"${asked}"` : "what you need"} and I'll start.`))
    return fauxAssistantMessage([
      fauxThinking(`Reading the request: ${asked.slice(0, 120)}. I'll check what I already know first, then test the idea in the sandbox before I answer, so the reply rests on something I ran rather than a guess.`),
      fauxToolCall("memory_search", { query: asked.slice(0, 80) }),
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
