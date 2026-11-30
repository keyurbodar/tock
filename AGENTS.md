# Tock

Packages own everything; apps only compose them.

- `packages/tokens`: every value (colour, type, space, size, radius, icon, motion, z, limits). Generated from CDS.
- `packages/ui`: every component, built on `@ui-sdk/solid`. No other primitives exist.
- `packages/motion`: every animation primitive and preset.
- `packages/protocol`: wire types shared by server and web.

The linter is the rulebook: `bun run check` must pass before any push or deploy.
