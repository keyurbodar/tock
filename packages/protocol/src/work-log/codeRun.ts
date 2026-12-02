/** A code run (codemode, dev plugins) as text: its console lines, then its value (a string verbatim, anything else as indented JSON), or its error. */
export function codeRunText(run: { readonly ok: boolean; readonly valueJson?: string; readonly logs: readonly string[]; readonly error?: string }): string {
  const lines = [...run.logs]
  if (!run.ok) lines.push(`Error: ${run.error ?? "unknown error"}`)
  else if (run.valueJson !== undefined) {
    const value = parseJson(run.valueJson)
    lines.push(value === undefined ? run.valueJson : typeof value === "string" ? value : JSON.stringify(value, null, 2))
  }
  return lines.join("\n")
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
