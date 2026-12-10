# Models & Providers (pi-ai)

## Sub-features
- Live provider enumeration from `@earendil-works/pi-ai` (43 providers, zero hardcoded catalog)
- OAuth plan sign-in (`registerBunOAuthFlows()` bundled loaders, device code & manual paste)
- Live API key validation before persisting to Vault (with `sessionId` for `opencode-go` / `x-opencode-session`)
- Model picker strict sync with connected providers only (auto-selecting a default on first connect)
- Provider logos from `https://models.dev/logos/<slug>.svg` with monogram fallback

## How to get to it (user POV)
- Open Settings (gear icon in bottom-left sidebar or `Cmd/Ctrl+,`) → **Models and providers**
- Or during Onboarding Step 2 (**Connect a model**)
- Composer bottom-right model picker trigger (`Connect a model` when 0 connected, or `<ProviderLogo /> <ModelName>`)

## Driving it with verify:pi-ai
```bash
export PATH="$HOME/.bun/bin:$PATH"
bun run verify:pi-ai
```
Observable end state:
- `listPiProviders` enumerates `>= 20` providers (43 currently).
- Every OAuth provider (`anthropic`, `github-copilot`, `kimi-coding`, `meta`, `openai`, `openai-codex`, `openrouter`, `radius`, `xai`) reaches `awaiting_auth` or `awaiting_input` with zero `import.meta.url.endsWith` or missing `deviceId` errors.
- `opencode-go` API key probe passes `sessionId: kiko-probe-opencode-go-*` and persists only on success.
- Invalid API key probe (`401`) throws and leaves Vault untouched.

## Gotchas
- Cloudflare Workers bundles have `import.meta.url === undefined`; `registerBunOAuthFlows()` MUST run at module init in `apps/server/src/runtime/provider-auth.ts`.
- Cloudflare Workers cannot open inbound TCP sockets (`node:http` `createServer().listen()`). Pure device-code providers (`github-copilot`, `kimi-coding`, `meta`, `xai`), `openai-codex` (device code), and `anthropic` (manual paste fallback) work natively in Workers; `openai` / `openrouter` loopback-only flows surface a clear message directing users to API key or OpenAI Codex device sign-in.
- `opencode-go` requires `x-opencode-session` via `options.sessionId` on every `completeSimple` call.
