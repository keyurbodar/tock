# Chat

## Sub-features
New chat url, composer send, bubbles, Show more on long bubbles, the inline work log (CDS): a text-only Worked for line over one row per step, open while the turn runs, rows and bodies opening in the frame you click, each row tipping its exact start time on hover.

## How to get to it (user POV)
Press the pencil, type in the composer, press Enter. Click "Worked for …" under a reply that used tools.

## Driving it with agent-browser
`bun scripts/verify.ts send worklog steps anchor thoughts toolio longrun`. `worklog`: text-only line, no plan checklist, rows mounted in the click's own task, every row's `data-tip` is HH:MM:SS and the shared tip shows exactly that. `steps`: open while live, folded once done, 32px CDS rows, durations, muted verb and brighter object, no marks on a clean run. `anchor`: a row opens and closes in the first frame with no height tween. `longrun`: streaming never removes and re-adds a row; a finished run folds into a sentence. `toolio`: the `$` command card with output and a done/duration foot.

`bun scripts/verify.ts showmore` (dev only) folds a long user bubble and a long reply (the faux model answers "Write one long paragraph…" with one), opens and closes them by click, Enter and Space with the bubble top and the button held still, checks a streamed reply stays open, the state survives a chat switch, and find and a quote jump open a folded reply.

## Gotchas
Only turns that call tools get an activity line; the faux model's first reply in a fresh Durable Object does.

Streaming: replies reveal in word groups (motion.stream.group words a beat, the newest group dimmed and settling over duration.word), code fences grow a whole line at a time and tables a whole row at a time, and one rAF glide (motion.stream.follow) keeps the newest line in view only while you sit at the end. Wheeling up, touching, pressing or selecting in the chat hands it to you until you come back to the end yourself. `bun scripts/verify.ts streamsmooth streamfollow revealstable`.
