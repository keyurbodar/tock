# Worker html_preview & html_render

## Sub-features
- Private Worker-side `html_preview` validating `vh`/`dvh`/root `height:100%`, `<script>` JS syntax via `@earendil-works/djs` WASM, sandbox storage checks, SVG `viewBox`, and `/api/files/*` refs
- Workspace file iteration (`/workspace/*.html` via `fs_write` / `fs_edit` -> `html_preview({ path })` -> `html_render({ path })`)
- Local pre-bundled `window.rough` (`/vendor/rough.js`) auto-injected when the HTML uses `rough.`
- Frameless 1:1 `t3code` `HtmlRenderFrame` with pre-paint `#tock-theme=`, `scrollIntoView` containment, and live dark/light `postMessage` sync
- Same-turn closed probe surfaces stripped from the timeline

## How to get to it (user POV)
Ask the agent to write an interactive Rough.js canvas visual to `/workspace/timeline.html`, check it with `html_preview`, and publish it with `html_render`.

## Driving it with agent-browser
1. Send the prompt and wait for the turn to settle.
2. Assert `iframe[src*="/api/visuals/"]` renders with `#tock-theme=` hash, height > 120, and zero console/page errors.
3. Inspect the served HTML via `fetch(iframe.src)` to confirm `<script src="http://localhost:${TOCK_VERIFY_PORT}/vendor/rough.js?v=4.6.6"></script>` was auto-injected and `content-security-policy` contains `sandbox allow-scripts`.
4. Flip `document.documentElement.classList` between `dark` and `light` and capture screenshots proving live re-theme without iframe reload.
5. After a turn that provably calls `show_surface` then `update_surface({ close: true })` in the same assistant turn, assert `[...document.querySelectorAll('[data-surface-id]')].every(el => !el.textContent.includes('Closed'))` so discarded probes never leak into the transcript.

## Gotchas
- Never place the mouse cursor over the `iframe` when issuing `mouse wheel` to scroll the outer timeline; move to the left margin (`x=350, y=300`).
