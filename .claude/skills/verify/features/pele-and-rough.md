# Pele Mermaid & Rough.js Sketches

## Sub-features
- Markdown ```` ```mermaid ```` rendered via `pele@1.13.0` (`pele/lazy`) + `DOMPurify` (zero legacy `mermaid` CDN or 1.8 MB bundle)
- Instant CSS-variable dark/light recolor via `.pele` (`--pele-*`, `--pele-series-1..8`)
- Interactive Sketch / Clean toggle powered by `roughjs` (`roughifySvg` / `unroughifySvg`)
- Interactive Palette cycler (`Gruvbox`, `Rose Pine`, `Catppuccin`, `Vivid`, `Nord`, `Tokyo Night`, `Dracula`), Copy Mermaid source, and Lightbox expand
- First-class SolidJS `Sketch` (`[data-surface-sketch]`) and `Diagram` nodes inside `show_surface`

## How to get to it (user POV)
Ask the agent to render a `show_surface` containing a `Sketch` (architecture whiteboard with `rect`, `arrow`, `ellipse`, `text`) and a `Diagram` (`handDrawn: true`, `palette: "rose-pine"`), plus a regular Markdown `mermaid` flowchart in the reply.

## Driving it with agent-browser
1. Send the prompt and wait for completion.
2. Assert `[data-surface-sketch] svg path` count > 4 (Rough.js hachure/stroke paths present).
3. Assert `[data-pele-diagram] svg` exists for both the embedded Surface `Diagram` and Markdown Mermaid block.
4. Toggle Sketch/Clean on the Markdown Pele diagram (`button:has-text("Clean")` / `button:has-text("Sketch")`) and verify `[data-rough-gen]` nodes appear and disappear cleanly.
5. Click the Palette button on `[data-surface-sketch]` and verify live re-render with updated stroke/fill colors.
6. Capture dark and light screenshots; click Expand to verify Lightbox opens with the serialized SVG blob.

## Gotchas
- Toolbar buttons sit at `opacity-0` until hover/focus on fine pointers; hover the figure or click via JS/keyboard focus when driving headlessly.
