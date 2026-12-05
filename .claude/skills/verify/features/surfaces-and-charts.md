# OpenUI, Surfaces & EvilCharts

## Sub-features
- **Native Solid 2.0 OpenUI Engine (` ```openui ` fenced blocks)**: frameless editorial rendering (`[data-openui-card]`), token-by-token streaming with exact-shape forward-reference `skullet` blueprints, and 0 ms client-side `$state` + derived expressions (`OptionCards`, `HeroMetric`, `Chips`, `EditableTable`, `EntityList`, `Carousel`, `CompositeCardBlock`, `OverviewCardBlock`, `SnippetCardBlock`, `VisualCardBlock`, `SectionBlock`, `Tabs`, `Disclosure`, `Modal`, `FollowUpBlock`, `Sources`, `@Filter`, `@Sort`, `@Sum`, `@Percent`, `@FormatCurrency`, `@Set`, `@Reset`, `@Copy`, `@ToAssistant`)
- Inline `show_surface` rendered via native `t3code` `sent-message` timeline row (zero duplicate work-log tool pill) for server-submitted forms
- `Stats`, 15 EvilCharts `echarts` SVG variants (`bar`, `stacked-bar`, `horizontal-bar`, `line`, `area`, `stacked-area`, `pie`, `donut`, `radial-bar`, `radar`, `scatter`, `funnel`, `gauge`, `treemap`, `sparkline`) with hover metric tooltips and clickable series legend
- Default Gruvbox palette (`#fe8019` / `#8ec07c` dark; `#d65d0e` / `#427b58` light) and live palette switching with whole-card palette harmony
- Hover toolbar with Palette cycler + Expand to Lightbox
- Fine-grained 0ms interactions: `OptionCards` instant reactive recalculation, `Chips` live filtering, inline `EditableTable`, editable `Breakdown` decimal input, always-tickable optimistic `Steps`, 0ms sortable `Table`, clean human user bubbles (zero raw `[surface-action]` JSON), and zero `torph` raining text

## How to get to it (user POV)
Start a new chat, ask the agent to build an interactive surface with `Stats`, `Chart`, `Breakdown`, `Form`, `Steps`, and a confirmed `Reset` action, then ask to regenerate the chart in `rose-pine` theme as an `area` chart.

## Driving it with agent-browser
1. Click `button[aria-label="New channel"]`, type the prompt into the composer, and click `[aria-label="Send"]`.
2. Wait until `[data-timeline-row-kind]` no longer includes `thinking`/`working`/`work-live`.
3. Assert `[data-surface-id]` exists, `[data-surface-chart] svg path[fill]` contains Gruvbox hexes, and no duplicate `show_surface` tool row exists.
4. Move the mouse over an `area`/`line` chart and assert a visible `.glass-menu` tooltip appears with hovered metric values; click a legend pill to toggle series visibility.
5. Click a `Steps` item and assert `aria-pressed="true"` flips immediately in 0ms without disabling the card; click `Reset`, capture the inline confirm bar (`Cancel` / `Confirm`), then click `Cancel`.
6. Send follow-up asking `update_surface` to switch palette to `rose-pine` and variant to `radial-bar` or `radar`; assert SVG fills update and user bubbles never display raw `[surface-action]` JSON.
7. Capture dark and light screenshots for both states.

## Gotchas
- `chatScroller` re-pins programmatic `scrollTop` assignments while following; scroll up with `agent-browser mouse move 350 300 && agent-browser mouse wheel -1800 0` in the margin outside iframes.
