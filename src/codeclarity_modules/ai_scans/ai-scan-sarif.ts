import type { AiScanFinding } from "./ai-scan-finding.entity";
import { isUnverified, parseDetail } from "./ai-scan-finding-view";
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

/** A SARIF 2.1.0 log of a scan's findings, without false positives and refuted ones nobody confirmed. */
export function toSarif(
  scan: { id: string; source_commit: string | null },
  items: SarifFinding[],
): Record<string, unknown> {
  const kept = items.filter(
    ({ finding }) =>
      finding.review_state === AiScanFindingReviewState.CONFIRMED ||
      (finding.verdict !== "refuted" &&
        finding.review_state !== AiScanFindingReviewState.FALSE_POSITIVE),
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
    return {
      ruleId,
      level: LEVELS[finding.severity ?? ""] ?? "warning",
      message: { text: finding.summary ?? ruleId },
      locations: finding.file ? [location(finding.file, finding.line)] : [],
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
