# Tock

Packages own everything; apps only compose them.

- Theme: `apps/web/src/index.css`, t3code's vendored theme (sync with `apps/web/scripts/sync-t3-theme.ts`); Tock-only rules sit below its TOCK marker. Limits and behaviour constants are `~/lib/limits` and `~/lib/behavior`.
- `packages/ui`: every component, built on `@ui-sdk/solid`. No other primitives exist.
- `packages/motion`: every animation primitive and preset.
- `packages/protocol`: wire types shared by server and web.

The linter is the rulebook: `bun run check` must pass before any push or deploy.
