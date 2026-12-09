import type { AiScanFinding } from "./ai-scan-finding.entity";
import { weaknessOf } from "./ai-scan-weaknesses";
import {
  AiScanFindingReviewSource,
  AiScanFindingReviewState,
} from "./ai-scans.types";

export interface FindingStep {
  file: string;
  line: number;
  note: string;
}

export interface FindingCitation {
  file: string;
  start_line: number;
  end_line: number;
  lines: string[];
  flag: string | null;
}

/** The verifier's help with acting on a finding it confirmed. */
export interface FindingAdvice {
  attacker: string | null;
  impact: string | null;
  fix: string | null;
  test: string | null;
}

/** The parts of a finding's detail the service writes, read defensively. */
export interface FindingDetail {
  explanation: string | null;
  source_to_sink: FindingStep[];
  citations: FindingCitation[];
  verifier: { summary: string; reason: string; probe: string | null } | null;
  advice: FindingAdvice | null;
  overlap: { key: string; by: "rule" | "model" }[];
  pass: number | null;
}

/** One finding as listed on the scan page. */
export interface FindingRow {
  id: string;
  key: string;
  also: string[];
  summary: string | null;
  severity: string | null;
  confidence: string | null;
  cwe: string | null;
  weakness: string | null;
  owasp: string | null;
  file: string | null;
  line: number | null;
  verdict: string | null;
  unverified: boolean;
  verifier_summary: string | null;
  citation_flags: string[];
  overlap: { key: string; by: "rule" | "model" }[];
  review_state: AiScanFindingReviewState;
  review_expires_on: Date | null;
  carried_from_scan_on: Date | null;
  // True when this scan found again what an earlier scan's finding was marked fixed for.
  found_again: boolean;
  is_new: boolean | null;
}

/** The finding's latest review, as its row needs it. */
export interface LatestReview {
  source: string;
  carried_from_scan_on: Date | null;
}

const text = (v: unknown): string | null => (typeof v === "string" ? v : null);
const int = (v: unknown): number | null =>
  typeof v === "number" && Number.isInteger(v) ? v : null;
const list = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v)
    ? v.filter(
        (x): x is Record<string, unknown> => !!x && typeof x === "object",
      )
    : [];

// Null when the verifier gave none, as for a refuted finding or an older scan.
function parseAdvice(v: unknown): FindingAdvice | null {
  if (!v || typeof v !== "object") return null;
  const given = v as Record<string, unknown>;
  const part = (key: string): string | null => {
    const said = text(given[key])?.trim();
    return said === undefined || said === "" ? null : said;
  };
  const advice = {
    attacker: part("attacker"),
    impact: part("impact"),
    fix: part("fix"),
    test: part("test"),
  };
  return Object.values(advice).some((p) => p !== null) ? advice : null;
}

export function parseDetail(
  detail: Record<string, unknown> | null,
): FindingDetail {
  const d = detail ?? {};
  const verifier =
    d["verifier"] && typeof d["verifier"] === "object"
      ? (d["verifier"] as Record<string, unknown>)
      : null;
  return {
    explanation: text(d["explanation"]),
    source_to_sink: list(d["source_to_sink"]).map((s) => ({
      file: text(s["file"]) ?? "",
      line: int(s["line"]) ?? 0,
      note: text(s["note"]) ?? "",
    })),
    citations: list(d["citations"]).map((c) => ({
      file: text(c["file"]) ?? "",
      start_line: int(c["start_line"]) ?? 0,
      end_line: int(c["end_line"]) ?? 0,
      lines: Array.isArray(c["lines"])
        ? c["lines"].filter((l): l is string => typeof l === "string")
        : [],
      flag: text(c["flag"]),
    })),
    verifier: verifier
      ? {
          summary: text(verifier["summary"]) ?? "",
          reason: text(verifier["reason"]) ?? "",
          probe: text(verifier["probe"]),
        }
      : null,
    advice: parseAdvice(d["advice"]),
    overlap: list(d["overlap"])
      .filter((o) => typeof o["key"] === "string")
      .map((o) => ({
        key: o["key"] as string,
        by: o["by"] === "model" ? ("model" as const) : ("rule" as const),
      })),
    pass: int(d["pass"]),
  };
}

/** The verifier gave no verdict, as when a scan stopped before verifying. */
export function isUnverified(finding: AiScanFinding): boolean {
  return finding.verdict !== "accepted" && finding.verdict !== "refuted";
}

export function toRow(
  finding: AiScanFinding,
  also: string[],
  latest: LatestReview | null,
): FindingRow {
  const detail = parseDetail(finding.detail);
  return {
    id: finding.id,
    key: finding.key,
    also,
    summary: finding.summary,
    severity: finding.severity,
    confidence: finding.confidence,
    cwe: finding.cwe,
    ...weaknessOf(finding.cwe),
    file: finding.file,
    line: finding.line,
    verdict: isUnverified(finding) ? null : finding.verdict,
    unverified: isUnverified(finding),
    verifier_summary: detail.verifier?.summary ?? null,
    citation_flags: detail.citations.flatMap((c, i) =>
      c.flag ? [`Citation ${i + 1}: ${c.flag}`] : [],
    ),
    overlap: detail.overlap,
    review_state: finding.review_state,
    review_expires_on: finding.review_expires_on,
    carried_from_scan_on: latest?.carried_from_scan_on ?? null,
    found_again: latest?.source === AiScanFindingReviewSource.FOUND_AGAIN,
    is_new: finding.is_new,
  };
}

/** A finding in the scan's count: not dismissed, and accepted by the verifier or confirmed by a person. */
export function countsAsFound(finding: AiScanFinding): boolean {
  if (finding.review_state === AiScanFindingReviewState.CONFIRMED) return true;
  return (
    finding.verdict === "accepted" &&
    finding.review_state === AiScanFindingReviewState.UNREVIEWED
  );
}
