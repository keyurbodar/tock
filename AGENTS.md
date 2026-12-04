# Tock

Packages own everything; apps only compose them.

- Theme: Linear's design system, extracted from linear.app. `apps/web/src/linear.css` holds every token (colours as `--color-<Linear name>` for light and `.dark`, radii, type scale, weights, shadows, focus ring, `--speed-*` and `--ease-*`); `apps/web/src/index.css` holds the rules, written only in those tokens. Components use the same tokens as Tailwind classes (`bg-bgBase`, `text-labelMuted`, `rounded-8`, `text-small`, `duration-(--speed-quickTransition)`, `ease-out-quad`); script animation reads them with `speed()` and `ease()` from `~/lib/motion`. A literal colour, duration or easing anywhere else fails `bun run check`. Limits and behaviour constants are `~/lib/limits` and `~/lib/behavior`.
- `apps/web/src/components/ui`: every primitive, built on `@ui-sdk/solid` (no `packages/ui` any more). No other primitives exist.
- `packages/client`: t3code's framework-free logic, ported by `packages/client/scripts/port` (see `roots.json`).
- `packages/protocol`: wire types shared by server and web.

The linter is the rulebook: `bun run check` must pass before any push or deploy.
