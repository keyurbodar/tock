# Tock design rules

Every rule traces to Keyur. Values are tokens in `apps/web/src/tokens.css`; `packages/lint/check.ts` enforces what it can, and its messages name the rule. A "why" marked (to confirm) was inferred and still needs Keyur's word.

## Precedence

1. **t3code decides structure and behaviour** (t3code pinned at `66526def`): markup, component split, logic and copy. Where t3code has nothing, follow orca, then dusk, then coworkers.
2. **Tock's tokens decide every visible value**: colours, durations, easings, radii, type and shadows come only from tokens.css. When a ported t3code line carries a border or a duration over 75ms, keep the line and swap only the value.
3. **No borders on UI components** (Surfaces).
4. **Every interaction is instant or at most `--speed-feedback` (75ms)** (Motion).
5. **No fallback cards** (Cards).

## Surfaces

- **Buttons, chips, badges, cards, menus, popovers, dialogs, toasts, toolbars, panels and control marks never draw a border, a transparent one or a 1px ring standing in for one included. Separate with a surface step (`bg-surface-raised`, `bg-control`) or a shadow token (`shadow-low|medium|high`).** Dividers inside long content (markdown tables, rules, alert edges, file-preview tables) are the exception, marked `lint-border-ok: <reason>`. Resets such as `border-0` are fine.
  Why: Keyur, "no borders on buttons or components". TOCK-57 removed `shadow-border` for the same reason.
- **Sidebar, thread and composer sit on one plane, separated by a surface step, never a line.**
  Why: Keyur, "one plane… no line beside it" (f39ad45).
- **Modal dialogs are glass** (`glass-dialog`, `shadow-high`), with the tinted `bg-surface-tint` footer.
  Why: Keyur's call, 2026-12-04.
- **Overlays are frosted glass: a translucent fill plus `backdrop-filter` blur.** Menus and popovers use `glass-menu`, dialogs and the palette `glass-dialog` over a blurred `dialog-backdrop`, and the composer's @, #, / menus and question and approval docks `before:glass` with `--glass-fill`. Never trade the glass for an opaque fill to satisfy another rule; tune `--glass-*` in tokens.css. The lint fails if a utility or surface loses its blur.
  Why: Keyur, "the blur is gone… we were using some cheap CSS trick before. we can keep that" (2026-12-04).

## Color

- **Fills use roles as they are: `bg-surface-hover|pressed|selected|sunken`, `wash-faint|wash|wash-strong`, `surface-tint`, `surface-veil`, `fg-soft`, `fg-subtle`, the scrim roles, the status tints. Never an opacity on a role (`bg-x/30`, `text-x/50`) or a colour function in a component. A missing shade is a new role in tokens.css.**
  Why: Keyur, "hover is one faint step; the open channel is three, so the two never read alike" (88cfe39).
- **The human bubble is a rose wash: light rose-894 with rose-167 ink, dark rose-167 with white ink. Never rose-470, blue or grey.**
  Why: (to confirm) a saturated rose shouted in light mode; the wash keeps the human side recognisable without competing with the reply.

## Typography

- **UI and chat text is `text-sm` (14/20). `text-ui` (13px) is for the timeline chips only. Tracking follows the size (`--text-*--letter-spacing`).**
  Why: (to confirm) Keyur rejected Linear's 13px density as too dense to read a chat in.
- **Text fields are `text-base pointer-fine:text-sm`**, so iOS never zooms on focus.

## Motion

- **Interactions are instant or at most `--speed-feedback` (75ms). Menus, popovers, tooltips, dialogs, peeks and the command palette open and close at once: no transition beyond colours and no starting or ending styles.** Exits a person asked for snap; a swipe exit may take 75ms.
- **Only motion nobody waits on runs longer**: `--speed-stream` for streaming text, the scroll glide, width morphs and entrances the system starts on its own (the follow-up row, the question and connection banners, the error banner); `--speed-flourish` for the reaction burst. The lint lists the files allowed each speed.
- **Perceivable waits come from `speed()` or `~/lib/behavior`**: no `setTimeout` literal, no `calc(var(--speed-*) * N)`, no `behavior: "smooth"`.
- **Keys and chat switches replay nothing**: `html[data-still]` (shell/resize.ts `hold()`) stops transitions and entrances while it is set.
- **Reduced motion keeps meaning**: nothing moves, colours and opacity still change, streaming words fade.
  Why: Keyur, "interactions instant (at most about 75ms of feedback motion), no slow blur-in".

## Interaction

- **Hover and press carry no delay; hover never scales.** Hover is fine-pointer only (the `hover:` variant is gated). Press is `active:scale-(--scale-press)`, and a transition list names every property a state changes.
- **Small controls get `hit-coarse`**, a 44px touch target with no layout change.
- **Sending a message ends the run in front of it.** A run that is working or parked on an unanswered ask is aborted first, its ask cleared everywhere (dock, "Waiting on you", the sidebar's Input), and the message starts the next turn. Picks plus a typed message answer the ask first and the message follows. The server does this in `chat.send`, so every client gets it.
  Why: Keyur, "make it kind of global rule that when i send msg it should terminate" (2026-12-04).
- **An ask shows once it is whole.** The dock and the ask's row appear when the harness holds the call, never while its arguments stream, and a run parked on an ask is waiting, not thinking: no Thinking row, no timer. A run that resumes after an answer times from the answer.
  Why: Keyur, "ask card comes very slowly, and glitchy way" (2026-12-04).

## Cards

- **Native trust and domain cards** are 1:1 Solid ports of t3code `@66526def` (or coworkers when t3code has no equivalent), citing their source `path@sha` in the file's top comment and styled strictly with Tock's semantic tokens. Generated surfaces may never spoof approvals, secrets, or permissions.
- **Generative Surfaces (`show_surface` / `update_surface`)** render as native Solid components built on `@ui-sdk/solid` primitives and `tokens.css` from a fixed semantic catalog (`@tock/protocol/surface`). No raw HTML, CSS, style props, or component borders.
- **Sandboxed HTML renders (`render_html`)** are a 1:1 port of t3code's `HtmlRenderFrame`: frameless directly on the thread background (no bubble, no outer card), served from an immutable HTTP URL (`/api/visuals/:id?v=:version`, never `srcdoc`), with cached measured heights and live theme sync.
