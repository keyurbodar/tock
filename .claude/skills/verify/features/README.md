# Tock Verification Feature Map

| Feature | File | What It Proves |
|---|---|---|
| Surfaces & EvilCharts | [surfaces-and-charts.md](./surfaces-and-charts.md) | Live streaming `show_surface` + `skullet`, `update_surface`, 15 EvilCharts SVG variants (`bar`/`stacked-bar`/`horizontal-bar`/`line`/`area`/`stacked-area`/`pie`/`donut`/`radial-bar`/`radar`/`scatter`/`funnel`/`gauge`/`treemap`/`sparkline`), hover tooltips, clickable legend, Gruvbox/Rose Pine harmony, optimistic `Steps`, sortable `Table`, `Breakdown`, `Form`, `action.confirm` |
| Pele Mermaid & Rough.js | [pele-and-rough.md](./pele-and-rough.md) | `pele/lazy` Mermaid rendering, CSS-var instant dark/light recolor, Rough.js Sketch/Clean toggle, palette cycler, direct SolidJS `Sketch` & `Diagram` surface nodes, Lightbox expand |
| Worker `html_preview` & `html_render` | [html-preview-and-render.md](./html-preview-and-render.md) | Private Worker `html_preview` validation (`vh`, `djs` WASM syntax check), workspace `/workspace/*.html` iteration, local `window.rough`, frameless `html_render` dark/light sync, zero same-turn `[Closed]` probe spam |
| Airy Streaming & Zero Re-stream | [airy-streaming.md](./airy-streaming.md) | Live `.tk-wd` blur-in during streaming deltas, zero `.tk-wd` spans after reload/remount |
