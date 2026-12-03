import { ExceptionKind } from "./exception.types";
import type { VulnerabilityException } from "./vulnerability-exception.entity";

const KIND_TEXT: Record<ExceptionKind, string> = {
  [ExceptionKind.NotAffected]: "not affected",
  [ExceptionKind.FalsePositive]: "a false positive",
  [ExceptionKind.AcceptedRisk]: "an accepted risk",
};

/** A date as exception texts word it: its UTC day, like 2027-03-01. */
export const dayText = (date: Date): string => date.toISOString().slice(0, 10);

/** What an exception covers, as the audit log words it. */
export function targetText(
  exception: Pick<VulnerabilityException, "vulnerability_id"> & {
    package?: string | null;
    version?: string | null;
  },
): string {
  if (!exception.package) return exception.vulnerability_id;
  const pkg = exception.version
    ? `${exception.package} ${exception.version}`
    : exception.package;
  return `${exception.vulnerability_id} in ${pkg}`;
}

/** How the audit log words an exception's kind. */
export const kindText = (kind: ExceptionKind): string => KIND_TEXT[kind];

/** What an existing exception records, and where, as the audit log words it. */
export function exceptionAuditText(
  exception: Pick<
    VulnerabilityException,
    "vulnerability_id" | "package" | "version" | "kind"
  > & { project?: { name: string } | null },
): string {
  const where = exception.project
    ? `in project ${exception.project.name}`
    : "in every project";
  return `${targetText(exception)} as ${kindText(exception.kind)} ${where}`;
}
