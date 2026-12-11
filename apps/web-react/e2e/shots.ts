/**
 * Screenshots of the sidebar's channel icons and the icon & color picker, from a seeded cache with no backend.
 *   node apps/web-react/e2e/shots.ts --origin http://localhost:8801 --out <dir> --label after
 */
import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { closeAll, makeEnv } from "./harness.ts"

const arg = (name: string, fallback: string) => {
  const at = process.argv.indexOf(name)
  return at >= 0 ? process.argv[at + 1]! : fallback
}
const origin = arg("--origin", "http://localhost:8801")
const out = arg("--out", "/tmp/kiko-shots")
const label = arg("--label", "shot")
mkdirSync(out, { recursive: true })

const channels: ReadonlyArray<readonly [string, string, string | null]> = [
  ["Design review", "palette", "plum"],
  ["Q4 budget", "currency-dollar", "teal"],
  ["Launch plan", "rocket-launch", "rose"],
  ["Bug triage", "bug", "ochre"],
  ["Research notes", "book-open", "sage"],
  ["Travel", "airplane-tilt", "sky"],
  ["Inbox zero", "envelope-simple", "lilac"],
  ["Metrics", "chart-line-up", "sand"],
  ["Team", "users", "slate"],
  ["Ideas", "lightbulb", null],
]
const now = Date.now()
const snapshot = {
  v: 1,
  schemaVersion: 5,
  savedAt: now,
  sessions: channels.map(([title, icon, tone], index) => ({ id: `chan-${index}`, title, updatedAt: now - index * 60_000, icon, tone, preview: "" })),
  active: null,
}

const env = await makeEnv(origin)
const session = await env.open({
  host: "https://kiko.test",
  setup: async (context) => {
    await context.addInitScript((value) => {
      localStorage.setItem("kiko:l0:v2", value)
      localStorage.setItem("kiko.onboarding.done.v1", "1")
    }, JSON.stringify(snapshot))
  },
})
const { page } = session
await page.setViewportSize({ width: 1280, height: 800 })
// Pinned channels show their icon in the sidebar; they come from the IndexedDB cache the app boots from.
await page.waitForLoadState("load")
await page.evaluate(
  (rows) =>
    new Promise<void>((resolve, reject) => {
      const open = indexedDB.open("tock", 5)
      open.onupgradeneeded = () => {
        for (const store of ["sessions", "meta", "outbox", "drafts", "thread_entries"]) open.result.createObjectStore(store, store === "sessions" ? { keyPath: "id" } : undefined)
        open.result.createObjectStore("thread_meta", { keyPath: "sessionId" })
      }
      open.onerror = () => reject(open.error)
      open.onsuccess = () => {
        const tx = open.result.transaction(["sessions", "meta"], "readwrite")
        for (const row of rows) tx.objectStore("sessions").put(row)
        tx.objectStore("meta").put(5, "schemaVersion")
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error)
      }
    }),
  channels.map(([title, icon, tone], index) => ({
    id: `chan-${index}`,
    title,
    preview: "",
    messageCount: 3,
    updatedAt: now - index * 60_000,
    busy: false,
    needs: null,
    needsKind: null,
    meta: { title, icon, tone, pinned: true, pinnedAt: now - index, unread: false },
  })),
)
await page.reload()
await page.getByText("Design review").first().waitFor({ timeout: 15_000 })
await page.waitForTimeout(800)
await page.locator("aside").first().screenshot({ path: join(out, `sidebar-${label}.png`) })
await page.screenshot({ path: join(out, `app-${label}.png`) })
await page.getByText("Design review").first().click({ button: "right" })
await page.getByText("Icon & color…").click()
await page.getByRole("dialog").waitFor()
await page.waitForTimeout(500)
await page.getByRole("dialog").screenshot({ path: join(out, `icon-picker-${label}.png`) })
console.log("wrote", join(out, `sidebar-${label}.png`), join(out, `icon-picker-${label}.png`))
await closeAll()
