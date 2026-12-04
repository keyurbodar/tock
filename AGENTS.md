# Tock

Packages own everything; apps only compose them.

- Theme: `apps/web/src/tokens.css` holds every token in three layers, documented at its top: primitives (raw `<hue>-<lightness>` ramps: Linear's greys and status hues, Tock's rose), semantic roles for light and `.dark` (`surface`, `fg`, `border`, `accent`, `focus`, `bubble-human`, `bubble-agent`, `sidebar`, `overlay`, status and categorical hues, plus the type scale, radii, shadows and motion), and component tokens only where one component needs them (composer glass, bubble radii). Sidebar, composer and dark raised surfaces are the base surface lifted by a `--lift-*` step, never colours of their own. `apps/web/src/index.css` holds the rules. Components use semantic or component tokens only, as Tailwind classes (`bg-surface`, `text-fg-muted`, `bg-accent`, `rounded-8`, `text-sm`, `duration-(--speed-feedback)`, `ease-out-quad`); script animation reads them with `speed()` and `ease()` from `~/lib/motion`. Interactions are instant or answer within `--speed-feedback`, capped by `--speed-max-interaction` (75ms); menus, popovers, dialogs and tooltips open instantly and nothing blurs in. A primitive, a literal colour, duration or easing, or an interaction slower than the cap anywhere else fails `bun run check`. Limits and behaviour constants are `~/lib/limits` and `~/lib/behavior`.
- `apps/web/src/components/ui`: every primitive, built on `@ui-sdk/solid` (no `packages/ui` any more). No other primitives exist.
- `packages/client`: t3code's framework-free logic, ported by `packages/client/scripts/port` (see `roots.json`).
- `packages/protocol`: wire types shared by server and web.

The linter is the rulebook: `bun run check` must pass before any push or deploy.
