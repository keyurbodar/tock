/**
 * The SINGLE dynamic fixture bootstrap boundary, gated on `import.meta.env.VITE_FIXTURES`.
 * Production builds tree-shake this branch completely so zero fixture code enters the bundle.
 */
import { setRpcTransport } from "~/lib/rpc"
import { registerWorkspaceSource } from "~/state/workspace"

let booted: Promise<void> | null = null

export function bootWorkspaceFixtures(): Promise<void> {
  if (!import.meta.env.VITE_FIXTURES) return Promise.resolve()
  booted ??= (async () => {
    const [connectionMod, workspaceMod, chatMod, fetchMod] = await Promise.all([
      import("../fixtures/connection"),
      import("../fixtures/workspace"),
      import("../fixtures/chat"),
      import("../fixtures/fetch"),
    ])
    fetchMod.installFixtureFetch()
    const fixtureConn = new connectionMod.FixtureConnection()
    chatMod.setActiveFixtureConnection(fixtureConn)
    setRpcTransport(fixtureConn)
    registerWorkspaceSource(workspaceMod.createFixtureWorkspaceSource(chatMod.postTaskAsk))
  })()
  return booted
}
