import type {
  ExceptionJustification,
  ExceptionKind,
} from "src/codeclarity_modules/exceptions/exception.types";
import { dayText } from "src/codeclarity_modules/exceptions/exception-wording";
import { ecosystemOf } from "src/codeclarity_modules/knowledge/osv/affected-package";
import type { ProjectRemediations } from "src/codeclarity_modules/remediations/remediation.types";
import {
  packageUrl,
  sbomEcosystemOf,
} from "src/codeclarity_modules/results/sbom/utils/package-url";

import type { VexStatement, VexStatementRemediation } from "./vex.types";

/** One stated instance of an analysis, with the newest exception matching it. */
export interface VexInstanceRow {
  id: string;
  vulnerability_id: string;
  analysis_vulnerability_id: string;
  aliases: string[];
  package: string;
  ecosystem: string | null;
  package_manager: string | null;
  installed_version: string;
  exception_kind: ExceptionKind | null;
  exception_justification: ExceptionJustification | null;
  exception_statement: string | null;
  exception_expires_on: Date | null;
  exception_updated_on: Date | null;
}

// Code unit order, so the document does not depend on the server's locale.
function compare(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

// The SBOM's purl of the instance's package; the package manager stands in for a missing ecosystem.
function purlOf(row: VexInstanceRow): string {
  const ecosystem = sbomEcosystemOf(
    row.ecosystem ?? ecosystemOf(row.package_manager),
  );
  return packageUrl(row.package, row.installed_version, ecosystem);
}

/**
 * One statement per vulnerability, package and installed version of `rows`,
 * merged across workspaces, sorted for a deterministic document.
 */
export function vexStatements(
  rows: VexInstanceRow[],
  remediations: ProjectRemediations | null,
  analysisTime: Date,
): VexStatement[] {
  const byInstance = new Map<string, VexStatementRemediation>();
  for (const remediation of remediations?.remediations ?? []) {
    for (const instance of remediation.instances) {
      byInstance.set(instance.instance_id, {
        package: remediation.package,
        target_version: remediation.target_version,
        command: remediation.command,
      });
    }
  }

  const statements = new Map<string, VexStatement>();
  for (const row of rows) {
    const purl = purlOf(row);
    const key = JSON.stringify([row.vulnerability_id, purl]);
    let statement = statements.get(key);
    if (!statement) {
      const aliases = new Set([...row.aliases, row.analysis_vulnerability_id]);
      aliases.delete(row.vulnerability_id);
      statement = {
        vulnerability_id: row.vulnerability_id,
        aliases: [...aliases].sort(compare),
        package: row.package,
        installed_version: row.installed_version,
        purl,
        timestamp: row.exception_updated_on ?? analysisTime,
        exception: row.exception_kind
          ? {
              kind: row.exception_kind,
              justification: row.exception_justification,
              statement: row.exception_statement ?? "",
              expires_on: row.exception_expires_on,
            }
          : null,
        remediations: [],
      };
      statements.set(key, statement);
    }
    const remediation = byInstance.get(row.id);
    if (
      !statement.exception &&
      remediation &&
      !statement.remediations.some(
        (r) => JSON.stringify(r) === JSON.stringify(remediation),
      )
    ) {
      statement.remediations.push(remediation);
    }
  }

  return [...statements.values()].sort(
    (a, b) =>
      compare(a.vulnerability_id, b.vulnerability_id) ||
      compare(a.package, b.package) ||
      compare(a.installed_version, b.installed_version) ||
      compare(a.purl, b.purl),
  );
}

/** The action that resolves an unexcepted statement, or "No fix available". */
export function remediationAction(statement: VexStatement): string {
  const actions = statement.remediations
    .map(
      (r) =>
        `Upgrade ${r.package} to ${r.target_version}${r.command ? `: ${r.command}` : ""}`,
    )
    .sort(compare);
  return actions.length > 0 ? actions.join("; ") : "No fix available";
}

/** What an accepted risk states as its action: until when the risk is accepted, and why. */
export function acceptedRiskAction(
  exception: NonNullable<VexStatement["exception"]>,
): string {
  return exception.expires_on
    ? `Risk accepted until ${dayText(exception.expires_on)}: ${exception.statement}`
    : `Risk accepted: ${exception.statement}`;
}
