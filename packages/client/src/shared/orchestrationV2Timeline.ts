// Ported from t3code:packages/shared/src/orchestrationV2Timeline.ts: the narration helper added by
// pingdotgg/t3code#47146 (head b0e8b913aa6b88a5f0aafaf1a2db75ea1d1d40f0): turnFoldReplies.ts reads it to tell WIP
// narration from a real answer. Tock ports no other declaration of that file; roots.json keeps it out of the sync.
const INTERIM_NARRATION_START_RE =
  /^(?:let me(?!\s+know\b)|i(?:['’]ll| will| am|['’]m) (?:now |going to )?(?:check|read|look|inspect|run|search|edit|update|fix|test|verify|start|open|create|write|build|investigate|fetch|pull|push|commit|wait|watch|review|compare|trace|find|grep|scan|query|continue|proceed|try|clean|kill|stop)|(?:now )?i(?:['’]m| am) (?:now |still |currently )?(?:checking|reading|looking|inspecting|running|searching|editing|updating|fixing|testing|verifying|starting|opening|creating|writing|building|investigating|fetching|pulling|pushing|committing|waiting|watching|reviewing|comparing|tracing|finding|grepping|scanning|querying|continuing|proceeding|trying|cleaning|killing|stopping)|now (?:let me(?!\s+know\b)|i(?:['’]ll| will| am|['’]m))|checking|reading|looking|running|searching|editing|updating|fixing|testing|verifying|starting|opening|writing|building|investigating|fetching|waiting|watching|continuing)\b/i;

export function looksLikeInterimNarration(text: string): boolean {
  return INTERIM_NARRATION_START_RE.test(text.trim());
}
