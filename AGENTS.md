# Tock

Packages own everything; apps only compose them.

- Theme: `apps/web/src/tokens.css` holds every token in three layers, documented at its top: primitives (raw `<hue>-<lightness>` ramps: Linear's greys and status hues, Tock's rose), semantic roles for light and `.dark` (`surface`, `fg`, `border`, `accent`, `focus`, `bubble-human`, `bubble-agent`, `sidebar`, `overlay`, status and categorical hues, plus the type scale, radii, shadows and motion), and component tokens only where one component needs them (composer glass, bubble radii). Sidebar, composer and dark raised surfaces are the base surface lifted by a `--lift-*` step, never colours of their own. `apps/web/src/index.css` holds the rules. Components use semantic or component tokens only, as Tailwind classes (`bg-surface`, `text-fg-muted`, `bg-accent`, `rounded-8`, `text-sm`, `duration-(--speed-feedback)`, `ease-out-quint`); script animation reads them with `speed()` and `ease()` from `~/lib/motion`. A primitive, a literal colour, duration or easing anywhere else fails `bun run check`. Motion, surfaces and interaction rules live in DESIGN.md. Limits and behaviour constants are `~/lib/limits` and `~/lib/behavior`.
- `apps/web/src/components/ui`: every primitive, built on `@ui-sdk/solid` (no `packages/ui` any more). No other primitives exist.
- `packages/client`: t3code's framework-free logic, ported by `packages/client/scripts/port` (see `roots.json`).
- `packages/protocol`: wire types shared by server and web.

Before building or changing UI, read DESIGN.md. In short, in this order:

1. t3code (pinned at 66526def) decides structure and behaviour: markup, component split, logic and copy. Where it has nothing, follow orca, then dusk, then coworkers.
2. Tock's tokens decide every visible value. When a ported line carries a border or a duration over 75ms, keep the line and swap the value.
3. No borders on UI components; separate with a surface step or a shadow token.
4. Every interaction is instant or at most `--speed-feedback` (75ms); overlays open at once. Only streaming and ambient motion nobody waits on runs longer.
5. No fallback cards: a card is a t3code port or nothing.

The linter is the rulebook: `bun run check` must pass before any push or deploy.
