import { createHash } from "crypto";

import {
  ExceptionJustification,
  ExceptionKind,
} from "src/codeclarity_modules/exceptions/exception.types";

import type { VexStatement, VexSubject } from "./vex.types";
import { remediationAction } from "./vex-statements";

/** One OpenVEX 0.2.0 statement. */
interface OpenVexStatement {
  vulnerability: { name: string; aliases?: string[] };
  timestamp: string;
  products: { "@id": string; subcomponents: { "@id": string }[] }[];
  status: "affected" | "not_affected";
  justification?: ExceptionJustification;
  impact_statement?: string;
  action_statement?: string;
}

/** An OpenVEX 0.2.0 document. */
export interface OpenVexDocument {
  "@context": string;
  "@id": string;
  author: string;
  timestamp: string;
  version: number;
  tooling: string;
  statements: OpenVexStatement[];
}

const day = (date: Date): string => date.toISOString().slice(0, 10);

// Status, justification and texts of one statement, per the spec's mapping table.
function statusOf(
  statement: VexStatement,
): Pick<
  OpenVexStatement,
  "status" | "justification" | "impact_statement" | "action_statement"
> {
  const exception = statement.exception;
  if (!exception) {
    return {
      status: "affected",
      action_statement: remediationAction(statement),
    };
  }
  if (exception.kind === ExceptionKind.NotAffected) {
    return {
      status: "not_affected",
      ...(exception.justification
        ? { justification: exception.justification }
        : {}),
      impact_statement: exception.statement,
    };
  }
  if (exception.kind === ExceptionKind.FalsePositive) {
    return {
      status: "not_affected",
      justification: ExceptionJustification.VulnerableCodeNotPresent,
      impact_statement: exception.statement,
    };
  }
  // An accepted risk is affected, and says until when it is accepted.
  return {
    status: "affected",
    action_statement: exception.expires_on
      ? `Risk accepted until ${day(exception.expires_on)}: ${exception.statement}`
      : `Risk accepted: ${exception.statement}`,
    impact_statement: exception.statement,
  };
}

/** The OpenVEX document of `subject`, issued at `generatedAt`; the same input gives the same document. */
export function toOpenVex(
  subject: VexSubject,
  generatedAt: Date,
): OpenVexDocument {
  const statements = subject.statements.map((statement): OpenVexStatement => ({
    vulnerability: {
      name: statement.vulnerability_id,
      ...(statement.aliases.length > 0 ? { aliases: statement.aliases } : {}),
    },
    timestamp: statement.timestamp.toISOString(),
    products: [
      {
        "@id": subject.product,
        subcomponents: [{ "@id": statement.purl }],
      },
    ],
    ...statusOf(statement),
  }));
  const body = {
    author: subject.author,
    timestamp: generatedAt.toISOString(),
    version: 1,
    tooling: "CodeClarity",
    statements,
  };
  // The id names the content, so the same data and time give the same document.
  const digest = createHash("sha256")
    .update(JSON.stringify([subject.product, body]))
    .digest("hex");
  return {
    "@context": "https://openvex.dev/ns/v0.2.0",
    "@id": `urn:codeclarity:vex:${digest}`,
    ...body,
  };
}
