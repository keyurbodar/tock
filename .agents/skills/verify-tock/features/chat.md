# Chat

## Sub-features
New chat url, composer send, bubbles, Show more on long bubbles, activity line, floating work log with expandable step bodies.

## How to get to it (user POV)
Press the pencil, type in the composer, press Enter. Click "Worked for …" under a reply that used tools.

## Driving it with agent-browser
`bun scripts/verify.ts send worklog`. The worklog journey asserts transparent backgrounds on `.tds-act-button`, `.tds-act-caret` and every `.tds-ws-line`, at rest and on hover.

`bun scripts/verify.ts showmore` (dev only) folds a long user bubble and a long reply (the faux model answers "Write one long paragraph…" with one), opens and closes them by click, Enter and Space with the bubble top and the button held still, checks a streamed reply stays open, the state survives a chat switch, and find and a quote jump open a folded reply.

## Gotchas
Only turns that call tools get an activity line; the faux model's first reply in a fresh Durable Object does.
