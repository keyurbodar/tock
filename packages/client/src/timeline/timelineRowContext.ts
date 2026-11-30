// Ported from t3code:apps/web/src/components/chat/timelineRowContext.ts (declarations Tock reaches; bodies verbatim).
import { type MessagesTimelineRow } from "./MessagesTimeline.logic";

export type TimelineWorkEntry = Extract<
  MessagesTimelineRow,
  { kind: "work" }
>["groupedEntries"][number];

export type TimelineRow = MessagesTimelineRow;
