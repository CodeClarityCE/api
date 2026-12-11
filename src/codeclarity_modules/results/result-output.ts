// The keys a stored plugin output keeps its analysis info under.
const INFO_KEYS = ["analysis_info", "analysisInfo"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A stored plugin output as responses return it: without its error list. */
export function withoutErrors(output: unknown): unknown {
  if (!isRecord(output)) return output;
  const copy: Record<string, unknown> = { ...output };
  for (const key of INFO_KEYS) {
    const info = Object.hasOwn(copy, key) ? copy[key] : undefined;
    if (isRecord(info) && Object.hasOwn(info, "errors")) {
      const { errors: _errors, ...rest } = info;
      copy[key] = rest;
    }
  }
  return copy;
}
