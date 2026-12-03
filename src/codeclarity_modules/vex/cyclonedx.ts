import { createHash } from "crypto";

import {
  ExceptionJustification,
  ExceptionKind,
} from "src/codeclarity_modules/exceptions/exception.types";

import type { VexStatement, VexSubject } from "./vex.types";
import { acceptedRiskAction, remediationAction } from "./vex-statements";

/** A dependency as the SBOM route serves it to the CLI. */
export interface CycloneDxDependency {
  name: string;
  version: string;
  purl?: string;
  license?: string;
}

type CycloneDxLicense = { expression: string } | { license: { name: string } };

/** One CycloneDX component, with keys in the order the CLI writes them. */
interface CycloneDxComponent {
  type: "library";
  "bom-ref": string;
  name: string;
  version?: string;
  purl: string;
  licenses?: CycloneDxLicense[];
}

type CycloneDxJustification =
  | "code_not_present"
  | "code_not_reachable"
  | "requires_environment"
  | "protected_by_mitigating_control";

interface CycloneDxAnalysis {
  state: "not_affected" | "false_positive" | "exploitable";
  justification?: CycloneDxJustification;
  response?: ("update" | "will_not_fix")[];
  detail?: string;
  lastUpdated: string;
}

interface CycloneDxVulnerability {
  id: string;
  references?: { id: string; source: { name: string; url: string } }[];
  recommendation?: string;
  analysis: CycloneDxAnalysis;
  affects: { ref: string }[];
}

/** A CycloneDX 1.6 BOM stating the vulnerabilities of its components. */
export interface CycloneDxDocument {
  bomFormat: "CycloneDX";
  specVersion: "1.6";
  serialNumber: string;
  version: number;
  metadata: {
    timestamp: string;
    tools: { components: { type: "application"; name: string }[] };
    authors: { name: string }[];
    component: { type: "application"; "bom-ref": string; name: string };
  };
  components: CycloneDxComponent[];
  vulnerabilities: CycloneDxVulnerability[];
}

const JUSTIFICATIONS: Record<ExceptionJustification, CycloneDxJustification> = {
  [ExceptionJustification.ComponentNotPresent]: "code_not_present",
  [ExceptionJustification.VulnerableCodeNotPresent]: "code_not_present",
  [ExceptionJustification.VulnerableCodeNotInExecutePath]: "code_not_reachable",
  [ExceptionJustification.VulnerableCodeCannotBeControlledByAdversary]:
    "requires_environment",
  [ExceptionJustification.InlineMitigationsAlreadyExist]:
    "protected_by_mitigating_control",
};

const SPDX_ID = /^[A-Za-z0-9.+-]+$/;

// Whether text reads as SPDX ids joined by AND, OR or WITH; the CLI's isSPDXExpression.
function isSpdxExpression(text: string): boolean {
  const tokens = text
    .replace(/\(/g, " ( ")
    .replace(/\)/g, " ) ")
    .split(/\s+/)
    .filter((token) => token !== "");
  let depth = 0;
  let wantId = true;
  for (const token of tokens) {
    switch (token) {
      case "(":
        if (!wantId) return false;
        depth++;
        break;
      case ")":
        depth--;
        if (wantId || depth < 0) return false;
        break;
      case "AND":
      case "OR":
      case "WITH":
        if (wantId) return false;
        wantId = true;
        break;
      default:
        if (!wantId || !SPDX_ID.test(token)) return false;
        wantId = false;
    }
  }
  return depth === 0 && !wantId;
}

// An SPDX expression as one, any other text as a licence name; the CLI's cdxLicenses.
function licensesOf(license: string | undefined): CycloneDxLicense[] {
  const text = (license ?? "").trim();
  if (text === "") return [];
  return isSpdxExpression(text)
    ? [{ expression: text }]
    : [{ license: { name: text } }];
}

/**
 * One library component per distinct package URL, sorted by it, exactly as the
 * CLI's cyclonedx format writes them (backend/internal/report/cyclonedx.go).
 */
function cycloneDxComponents(
  dependencies: CycloneDxDependency[],
): CycloneDxComponent[] {
  const byPurl = new Map<string, CycloneDxComponent>();
  for (const d of dependencies) {
    if (!d.purl || byPurl.has(d.purl)) continue;
    const licenses = licensesOf(d.license);
    byPurl.set(d.purl, {
      type: "library",
      "bom-ref": d.purl,
      name: d.name,
      ...(d.version ? { version: d.version } : {}),
      purl: d.purl,
      ...(licenses.length > 0 ? { licenses } : {}),
    });
  }
  // Code unit order, as Go compares strings.
  return [...byPurl.values()].sort((a, b) => {
    if (a.purl === b.purl) return 0;
    return a.purl < b.purl ? -1 : 1;
  });
}

// The analysis of one statement, per the spec's mapping table.
function analysisOf(
  statement: VexStatement,
): Omit<CycloneDxAnalysis, "lastUpdated"> {
  const exception = statement.exception;
  if (!exception) {
    return {
      state: "exploitable",
      ...(statement.remediations.length > 0
        ? { response: ["update" as const] }
        : {}),
    };
  }
  if (exception.kind === ExceptionKind.NotAffected) {
    return {
      state: "not_affected",
      ...(exception.justification
        ? { justification: JUSTIFICATIONS[exception.justification] }
        : {}),
      detail: exception.statement,
    };
  }
  if (exception.kind === ExceptionKind.FalsePositive) {
    return { state: "false_positive", detail: exception.statement };
  }
  return {
    state: "exploitable",
    response: ["will_not_fix"],
    detail: exception.statement,
  };
}

// The action an unexcepted statement or an accepted risk recommends; none for a not affected one.
function recommendationOf(
  statement: VexStatement,
): Pick<CycloneDxVulnerability, "recommendation"> {
  const exception = statement.exception;
  if (!exception) return { recommendation: remediationAction(statement) };
  return exception.kind === ExceptionKind.AcceptedRisk
    ? { recommendation: acceptedRiskAction(exception) }
    : {};
}

// A name-based (version 5) UUID of `name`, so the same content gets the same serial number.
function uuidOf(name: string): string {
  // RFC 4122's URL namespace.
  const namespace = Buffer.from("6ba7b8119dad11d180b400c04fd430c8", "hex");
  const bytes = createHash("sha1")
    .update(namespace)
    .update(name)
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * The CycloneDX 1.6 VEX of `subject` over the analysis's `dependencies`,
 * issued at `generatedAt`; the same input gives the same document.
 */
export function toCycloneDx(
  subject: VexSubject,
  dependencies: CycloneDxDependency[],
  generatedAt: Date,
): CycloneDxDocument {
  // A statement's package missing from the SBOM still gets a component, so every affects resolves.
  const components = cycloneDxComponents([
    ...dependencies,
    ...subject.statements.map((s) => ({
      name: s.package,
      version: s.installed_version,
      purl: s.purl,
    })),
  ]);
  const vulnerabilities = subject.statements.map(
    (statement): CycloneDxVulnerability => ({
      id: statement.vulnerability_id,
      ...(statement.aliases.length > 0
        ? {
            references: statement.aliases.map((id) => ({
              id,
              source: {
                name: "OSV",
                url: `https://osv.dev/vulnerability/${encodeURIComponent(id)}`,
              },
            })),
          }
        : {}),
      ...recommendationOf(statement),
      analysis: {
        ...analysisOf(statement),
        lastUpdated: statement.timestamp.toISOString(),
      },
      affects: [{ ref: statement.purl }],
    }),
  );
  const body = {
    metadata: {
      timestamp: generatedAt.toISOString(),
      tools: {
        components: [{ type: "application" as const, name: "CodeClarity" }],
      },
      authors: [{ name: subject.author }],
      component: {
        type: "application" as const,
        "bom-ref": subject.product,
        name: subject.project_name,
      },
    },
    components,
    vulnerabilities,
  };
  return {
    bomFormat: "CycloneDX",
    specVersion: "1.6",
    serialNumber: `urn:uuid:${uuidOf(JSON.stringify(body))}`,
    version: 1,
    ...body,
  };
}
