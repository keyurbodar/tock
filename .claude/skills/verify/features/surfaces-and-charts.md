# Surfaces & EvilCharts

## Sub-features
- Inline `show_surface` rendered via native `t3code` `sent-message` timeline row (zero duplicate work-log tool pill)
- `Stats`, EvilCharts `echarts` SVG (`bar`, `line`, `area`, `pie`, `donut`, `radar`, `sparkline`)
- Default Gruvbox palette (`#fe8019` / `#8ec07c` dark; `#d65d0e` / `#427b58` light) and live `update_surface` switch to Rose Pine (`#eb6f92` / `#9ccfd8`)
- Interactive palette cycler button on chart hover
- Editable `Breakdown` decimal input, `Form` (`TextField`, `Select`, `Slider`, `Toggle`, `Choice`), tickable `Steps` (`!h-auto` multi-line clearance), and inline `action.confirm` bar

## How to get to it (user POV)
Start a new chat, ask the agent to build an interactive surface with `Stats`, `Chart`, `Breakdown`, `Form`, `Steps`, and a confirmed `Reset` action, then ask to regenerate the chart in `rose-pine` theme as an `area` chart.

## Driving it with agent-browser
1. Click `button[aria-label="New channel"]`, type the prompt into the composer, and click `[aria-label="Send"]`.
2. Wait until `[data-timeline-row-kind]` no longer includes `thinking`/`working`/`work-live`.
3. Assert `[data-surface-id]` exists, `[data-surface-chart] svg path[fill]` contains Gruvbox hexes, and no duplicate `show_surface` tool row exists.
4. Click `Reset`, capture screenshot proving the inline confirm bar appears (`Cancel` / `Confirm`), then click `Cancel`.
5. Send follow-up asking `update_surface` to switch palette to `rose-pine` and variant to `area`; assert SVG fills update to `#eb6f92` / `#9ccfd8`.
6. Capture dark and light screenshots for both states.

## Gotchas
- `chatScroller` re-pins programmatic `scrollTop` assignments while following; scroll up with `agent-browser mouse move 350 300 && agent-browser mouse wheel -1800 0` in the margin outside iframes.
