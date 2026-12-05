# Airy Streaming & Zero Re-stream

## Sub-features
- Index-stable `HastTextComponent` + append-only `AiryWordRun` producing smooth `.tk-wd` blur-in during live token streaming
- Latched airy mode so completion finishes without DOM teardown or height snap
- Bounded `settledStreamingIds` preventing completed messages from re-streaming on scroll, channel switch, or reload

## How to get to it (user POV)
Send any prompt that produces a multi-sentence reply, observe live word reveal, then reload the thread URL.

## Driving it with agent-browser
1. While `[data-timeline-row-kind]` contains `thinking`/`work-live`/streaming `message`, sample `document.querySelectorAll('.tk-wd').length` and confirm `> 0`.
2. After the turn settles, reload the thread URL (`agent-browser open <thread-url>`).
3. Wait 1.2s and assert `document.querySelectorAll('.tk-wd').length === 0`.

## Gotchas
- `agent-browser wait --load networkidle` can time out on long-lived WebSocket connections; follow with `sleep 1.2` and assert directly on DOM state.
