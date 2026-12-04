/**
 * Scroll drift check: drives a real browser through a whole turn while the chat is pinned at the end, then through a
 * chat switch and a reload, and fails if any painted frame sits more than 1px off the end.
 *
 *   bun run scroll-check --url http://localhost:8787 [--prompt "the login keeps looping"] [--seconds 9]
 *
 * Needs a running dev server on the demo model (apps/server/.dev.vars) and agent-browser on PATH. It opens a new chat,
 * fills it past one screen with demo turns, and measures from then on. Each frame is sampled by a ResizeObserver
 * created after the transcript's, so the sample sees the frame as it paints, after the transcript has pinned it.
 */
import { $ } from "bun"

const arg = (name: string, fallback: string) => {
  const at = process.argv.indexOf(`--${name}`)
  return at > 0 ? process.argv[at + 1]! : fallback
}
const base = arg("url", "http://localhost:8787")
const prompt = arg("prompt", "the login keeps looping")
const seconds = Number(arg("seconds", "9"))
const session = arg("session", "scroll-drift")
const LIMIT_PX = 1

const ab = async (...args: string[]) => (await $`agent-browser --session ${session} --args --no-sandbox ${args}`.quiet().text()).trim()
const evaluate = async <T>(script: string): Promise<T> => JSON.parse(await ab("eval", script)) as T
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const send = async (text: string) => {
  await ab("find", "role", "textbox", "click")
  await ab("keyboard", "type", text)
  await ab("press", "Enter")
}

const PROBE = `(() => {
  const viewport = () => document.querySelector('[data-timeline-viewport]:not([data-kept])');
  const probe = window.__drift = { frames: [], run: true };
  const tick = () => {
    if (!probe.run) return;
    const observer = new ResizeObserver(() => {
      observer.disconnect();
      const s = viewport();
      if (s) probe.frames.push(Math.round(s.scrollHeight - s.scrollTop - s.clientHeight));
    });
    observer.observe(document.documentElement);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  return 1;
})()`
const STOP = "(() => { window.__drift.run = false; return JSON.stringify(window.__drift.frames) })()"
const measure = async (during: () => Promise<void>) => {
  await ab("eval", PROBE)
  await during()
  return JSON.parse(await evaluate<string>(STOP)) as number[]
}

const failures: string[] = []
const check = (phase: string, frames: number[]) => {
  const drifted = frames.filter((dist) => dist > LIMIT_PX)
  console.log(`${phase}: ${frames.length} frames, ${drifted.length} off the end, worst ${Math.max(0, ...frames)}px`)
  if (frames.length === 0) failures.push(`${phase}: no frames sampled`)
  if (drifted.length > 0) failures.push(`${phase}: ${drifted.length} frames drifted (worst ${Math.max(...drifted)}px)`)
}

await ab("set", "viewport", "1280", "860")
await ab("open", base)
await sleep(3000)
await ab("find", "role", "button", "click", "--name", "New Chat")
await sleep(1500)
for (let turn = 0; turn < 3; turn++) {
  await send(prompt)
  await sleep(seconds * 1000)
}
const chat = await ab("get", "url")

check("turn", await measure(async () => {
  await send(prompt)
  await sleep(seconds * 1000)
}))

await ab("open", base)
await sleep(2000)
check("switch back", await measure(async () => {
  await ab("eval", `history.pushState(null, "", ${JSON.stringify(new URL(chat).pathname)}); dispatchEvent(new PopStateEvent("popstate")); 1`)
  await sleep(2000)
}))

await ab("reload")
await sleep(3000)
check("after reload", await measure(() => sleep(2000)))

await ab("close")
if (failures.length > 0) {
  console.error(failures.join("\n"))
  process.exit(1)
}
console.log("scroll stays pinned: no frame drifted more than 1px")
