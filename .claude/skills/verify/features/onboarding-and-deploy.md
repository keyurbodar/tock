# Onboarding & Cloudflare BYO Deploy

## Sub-features
- Blurred backdrop pre-auth (real AppShell never exposed before onboarding completes)
- Clerk sign-in + Cloudflare OAuth PKCE / API token fallback
- Automatic recovery for legacy `OwnerDO` (`[10064]`) and plain non-DO (`[10061]`) Workers
- Post-deploy WebSocket readiness wait before Step 2 provider connect
- Restart / account-switch state isolation (`key={userId ?? "signed-out"}`)

## How to get to it (user POV)
- Visit `https://app.kiko.works` in a fresh browser profile (or Maintenance → Restart onboarding)

## Driving it with verify:browser and verify:matrix
```bash
export PATH="$HOME/.bun/bin:$PATH"
bun run verify:browser
CLOUDFLARE_ACCOUNT_ID="<id>" CLOUDFLARE_API_TOKEN="<token>" bun run verify:matrix
```
Observable end state:
- `verify:browser`: `4/4 passed, 0 failed` (cold boot `< 3s`, Clerk-blocked paints immediately, stale localStorage isolated, `/connect/callback?code=...` renders cleanly).
- `verify:matrix`: fresh R2-off, fresh R2-on, in-place upgrade, legacy `OwnerDO`, and plain Worker scenarios deploy and pass health + CORS + WS/DO RPC.

## Gotchas
- Newly deployed `workers.dev` subdomains can briefly return `{ enabled: false }` on immediate `GET .../subdomain`; `ensureWorkersDevRouteEnabled` retries with backoff.
- Never delete `hbanalytics`, `stats`, or `xeffect` Cloudflare resources.
