/**
 * A fake of everything the control plane calls out to (Cloudflare API, OAuth token endpoint, DNS-over-HTTPS, Clerk JWKS,
 * the deployed backend's health), served to the Workers runtime as its outbound service. Tests steer it through
 * https://fake.test/state and read back what was called.
 */
import { generateKeyPairSync, type JsonWebKey } from "node:crypto"

interface FakeState {
  accounts: number
  workerExists: boolean
  uploadError: string | null
  nxdomainAnswers: number
  exchanges: Record<string, number>
  uploads: Array<{ worker: string; fresh: boolean; bindings: string[] }>
  deletes: number
}

const initial = (): FakeState => ({
  accounts: 1,
  workerExists: false,
  uploadError: null,
  nxdomainAnswers: 0,
  exchanges: {},
  uploads: [],
  deletes: 0,
})

let state = initial()

const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
export const clerkPrivateJwk = JSON.stringify({ ...privateKey.export({ format: "jwk" }), kid: "test-kid", alg: "RS256" })
const clerkPublicJwk: JsonWebKey = { ...publicKey.export({ format: "jwk" }), kid: "test-kid", alg: "RS256", use: "sig" }

const cf = (result: unknown, status = 200) => Response.json({ success: status < 300, result, errors: [] }, { status })
const cfError = (code: number, message: string, status = 400) =>
  Response.json({ success: false, result: null, errors: [{ code, message }] }, { status })

export async function fakeOutbound(request: Request): Promise<Response> {
  const url = new URL(request.url)
  if (url.host === "fake.test") {
    if (request.method === "POST") {
      const patch = (await request.json()) as Partial<FakeState> & { reset?: boolean }
      state = patch.reset ? { ...initial(), ...patch } : { ...state, ...patch }
      delete (state as { reset?: boolean }).reset
    }
    return Response.json(state)
  }
  if (url.host === "clerk.test" && url.pathname === "/.well-known/jwks.json") return Response.json({ keys: [clerkPublicJwk] })
  if (url.host === "dash.cloudflare.com" && url.pathname === "/oauth2/token") {
    const form = new URLSearchParams(await request.text())
    if (form.get("grant_type") === "refresh_token") {
      return Response.json({ access_token: "cf-access-2", refresh_token: "cf-refresh-2", expires_in: 3600 })
    }
    const code = form.get("code") ?? ""
    state.exchanges[code] = (state.exchanges[code] ?? 0) + 1
    if (state.exchanges[code] > 1) return Response.json({ error: "invalid_grant", error_description: "code already used" }, { status: 400 })
    return Response.json({ access_token: "cf-access-1", refresh_token: "cf-refresh-1", expires_in: 3600 })
  }
  if (url.host === "cloudflare-dns.com") {
    if (state.nxdomainAnswers > 0) {
      state.nxdomainAnswers -= 1
      return Response.json({ Status: 3 })
    }
    return Response.json({ Status: 0, Answer: [{ type: 1, data: "104.21.0.1" }] })
  }
  if (url.host.endsWith(".workers.dev") && url.pathname === "/api/v1/health") {
    return Response.json({ ok: true, version: "0.3.0", protocol: 3, capabilities: { r2: false, maxFileBytes: 4194304, email: false, headless: true } })
  }
  if (url.host === "api.cloudflare.com") {
    const path = url.pathname.replace("/client/v4", "")
    if (path === "/accounts") {
      return cf(Array.from({ length: state.accounts }, (_, i) => ({ id: `acct${i + 1}aaaaaaaa`, name: `Account ${i + 1}` })))
    }
    const scripts = /^\/accounts\/([^/]+)\/workers\/scripts\/([^/]+)(\/.*)?$/.exec(path)
    if (scripts) {
      const [, , worker, rest] = scripts
      if (request.method === "DELETE") {
        state.deletes += 1
        return cf(null)
      }
      if (rest === "/script-settings") return state.workerExists ? cf({}) : cfError(10007, "workers.api.error.script_not_found", 404)
      if (rest === "/subdomain") return cf({ enabled: true })
      if (request.method === "PUT" && rest === undefined) {
        if (state.uploadError) return cfError(10064, state.uploadError)
        const form = await request.formData()
        const metadata = JSON.parse(await (form.get("metadata") as Blob).text()) as {
          migrations?: unknown
          bindings: Array<{ name: string }>
        }
        state.uploads.push({ worker: worker!, fresh: metadata.migrations !== undefined, bindings: metadata.bindings.map((b) => b.name) })
        state.workerExists = true
        return cf({ id: worker })
      }
    }
    if (path.endsWith("/workers/subdomain")) return cf({ subdomain: "fake-sub" })
    if (path.endsWith("/r2/buckets")) return request.method === "POST" ? cf({}) : cf({ buckets: [] })
  }
  return new Response(`fake outbound: no route for ${request.method} ${url.href}`, { status: 599 })
}
