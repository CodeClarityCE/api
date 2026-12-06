import type { FindingCitation } from "./ai-scan-finding-view";

// How far from a later finding's line the earlier sink lines may have moved.
const NEAR_LINES = 20;

/** What carry-over compares: place, attack focus and the cited lines. */
export interface MatchableFinding {
  file: string | null;
  line: number | null;
  focus: string | null;
  citations: FindingCitation[];
}

// The quoted lines of the citation holding the sink (the finding's own line), else the last one.
function sinkLines(finding: MatchableFinding): string[] {
  const { line, citations } = finding;
  const sink =
    citations.find(
      (c) => line !== null && c.start_line <= line && line <= c.end_line,
    ) ?? citations.at(-1);
  return (sink?.lines ?? []).map((l) => l.trim()).filter((l) => l !== "");
}

/**
 * Whether a later scan's finding is the earlier one: same file and attack focus,
 * with every earlier quoted sink line still found near the later finding's line.
 */
export function isSameFinding(
  earlier: MatchableFinding,
  later: MatchableFinding,
): boolean {
  if (!earlier.file || earlier.file !== later.file) return false;
  if (!earlier.focus || earlier.focus !== later.focus) return false;
  const wanted = sinkLines(earlier);
  if (wanted.length === 0 || later.line === null) return false;
  const laterLine = later.line;
  const near = new Set<string>();
  for (const c of later.citations) {
    if (c.file !== later.file) continue;
    c.lines.forEach((text, i) => {
      if (Math.abs(c.start_line + i - laterLine) <= NEAR_LINES) {
        near.add(text.trim());
      }
    });
  }
  return wanted.every((l) => near.has(l));
}
