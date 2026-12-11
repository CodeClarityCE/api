import { ownValue } from "src/utils/own-value";

import type { AiScanFinding } from "./ai-scan-finding.entity";
import {
  type FindingCitation,
  type FindingDetail,
  isUnverified,
  parseDetail,
} from "./ai-scan-finding-view";
import { weaknessOf } from "./ai-scan-weaknesses";
import { AiScanFindingReviewState } from "./ai-scans.types";

const LEVELS: Record<string, string> = {
  critical: "error",
  high: "error",
  medium: "warning",
  low: "note",
};

/** A finding with the statement of its latest review. */
export interface SarifFinding {
  finding: AiScanFinding;
  note: string | null;
}

interface SarifLocation {
  physicalLocation: {
    artifactLocation: { uri: string };
    region?: { startLine: number };
  };
}

const location = (file: string, line: number | null): SarifLocation => ({
  physicalLocation: {
    artifactLocation: { uri: file },
    ...(line ? { region: { startLine: line } } : {}),
  },
});

// The summary first, since viewers short of space show only the first sentence.
function messageText(summary: string, detail: FindingDetail): string {
  const { advice } = detail;
  return [
    summary,
    detail.explanation,
    advice?.attacker && `Who can attack: ${advice.attacker}`,
    advice?.impact && `Impact: ${advice.impact}`,
    advice?.fix && `Suggested fix: ${advice.fix}`,
    advice?.test && `Test to add: ${advice.test}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

// Quotes that failed the citation check are left out.
const quotes = (citations: FindingCitation[]): Record<string, unknown>[] =>
  citations
    .filter((c) => c.flag === null && c.start_line > 0)
    .map((c, id) => ({
      id,
      physicalLocation: {
        artifactLocation: { uri: c.file },
        region: {
          startLine: c.start_line,
          endLine: Math.max(c.start_line, c.end_line),
          snippet: { text: c.lines.join("\n") },
        },
      },
      message: { text: "Code the finding relies on" },
    }));

/** A SARIF 2.1.0 log of a scan's findings, without fixed ones, false positives and refuted ones nobody confirmed. */
export function toSarif(
  scan: { id: string; source_commit: string | null },
  items: SarifFinding[],
): Record<string, unknown> {
  const kept = items.filter(
    ({ finding }) =>
      finding.review_state === AiScanFindingReviewState.CONFIRMED ||
      (finding.verdict !== "refuted" &&
        finding.review_state !== AiScanFindingReviewState.FALSE_POSITIVE &&
        finding.review_state !== AiScanFindingReviewState.FIXED),
  );
  const rules = new Map<string, Record<string, unknown>>();
  const results = kept.map(({ finding, note }) => {
    const ruleId = finding.cwe ?? "ai-scan-finding";
    if (!rules.has(ruleId)) {
      const { weakness } = weaknessOf(finding.cwe);
      rules.set(ruleId, {
        id: ruleId,
        ...(weakness ? { name: weakness } : {}),
        shortDescription: { text: weakness ?? ruleId },
      });
    }
    const detail = parseDetail(finding.detail);
    const relatedLocations = quotes(detail.citations);
    return {
      ruleId,
      level: ownValue(LEVELS, finding.severity ?? "") ?? "warning",
      message: { text: messageText(finding.summary ?? ruleId, detail) },
      locations: finding.file ? [location(finding.file, finding.line)] : [],
      ...(relatedLocations.length > 0 ? { relatedLocations } : {}),
      ...(detail.source_to_sink.length > 0
        ? {
            codeFlows: [
              {
                threadFlows: [
                  {
                    locations: detail.source_to_sink.map((step) => ({
                      location: {
                        ...location(step.file, step.line),
                        message: { text: step.note },
                      },
                    })),
                  },
                ],
              },
            ],
          }
        : {}),
      ...(finding.review_state === AiScanFindingReviewState.ACCEPTED_RISK
        ? {
            suppressions: [
              {
                kind: "external",
                status: "accepted",
                justification: note ?? "",
              },
            ],
          }
        : {}),
      properties: {
        key: finding.key,
        estimated_severity: finding.severity,
        confidence: finding.confidence,
        verdict: isUnverified(finding) ? null : finding.verdict,
        review_state: finding.review_state,
      },
    };
  });
  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "CodeClarity AI scan (preview)",
            informationUri: "https://www.codeclarity.io",
            rules: [...rules.values()],
          },
        },
        results,
        properties: {
          preview: true,
          label:
            "AI scan findings are suggestions from a language model and need your review.",
          ai_scan_id: scan.id,
          source_commit: scan.source_commit,
        },
      },
    ],
  };
}
