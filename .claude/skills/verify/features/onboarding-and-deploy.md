# Onboarding & Cloudflare BYO Deploy

## Sub-features
- Blurred backdrop pre-auth (real AppShell never exposed before onboarding completes)
- Clerk sign-in + Cloudflare OAuth PKCE / API token fallback
- Automatic recovery for legacy `OwnerDO` (`[10064]`) and plain non-DO (`[10061]`) Workers
- Post-deploy WebSocket readiness wait before Step 2 provider connect
- Restart / account-switch state isolation (`key={userId ?? "signed-out"}`)

## How to get to it (user POV)
- Visit `https://app.kiko.works` in a fresh browser profile (or Maintenance → Restart onboarding)

## Driving it with verify:browser and the control-plane canary
```bash
export PATH="$HOME/.bun/bin:$PATH"
bun run verify:browser
CLOUDFLARE_ACCOUNT_ID="<id>" CLOUDFLARE_API_TOKEN="<token>" bun run --cwd apps/control-plane canary
```
Observable end state:
- `verify:browser`: `4/4 passed, 0 failed` (cold boot `< 3s`, Clerk-blocked paints immediately, stale localStorage isolated, `/connect/callback?code=...` renders cleanly).
- canary: `6 passed` (fresh connect job to protocol 4, in-place upgrade keeping the access key, v3-to-v4 update, upgrade race, legacy Durable Object class refused and kept, cold isolate), and no `kiko-canary-ryz-*` script left in the account.

## Gotchas
- Newly deployed `workers.dev` subdomains can briefly return `{ enabled: false }` on immediate `GET .../subdomain`; `ensureWorkersDevRouteEnabled` retries with backoff.
- Never delete `hbanalytics`, `stats`, or `xeffect` Cloudflare resources.
