import { MemberRole } from "src/base_modules/organizations/memberships/orgMembership.types";

import { ACCEPTED_RISK_MAX_DAYS, ExceptionKind } from "./exception.types";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The weakest role that may create, edit or revoke an exception: an accepted
 * risk or an organization-wide one (no project) needs an admin.
 */
export function roleNeededFor(
  kind: ExceptionKind,
  projectId: string | null,
): MemberRole {
  return kind === ExceptionKind.AcceptedRisk || projectId === null
    ? MemberRole.ADMIN
    : MemberRole.USER;
}

/** Why `expiresOn` is refused for an exception of `kind`, or null when it is allowed. */
export function expiryProblem(
  kind: ExceptionKind,
  expiresOn: Date | null,
  now: Date = new Date(),
): string | null {
  if (expiresOn === null) {
    return kind === ExceptionKind.AcceptedRisk
      ? "expires_on is required for accepted_risk"
      : null;
  }
  if (expiresOn.getTime() <= now.getTime()) {
    return "expires_on must be in the future";
  }
  if (
    kind === ExceptionKind.AcceptedRisk &&
    expiresOn.getTime() > now.getTime() + ACCEPTED_RISK_MAX_DAYS * DAY_MS
  ) {
    return `expires_on must be at most ${ACCEPTED_RISK_MAX_DAYS} days ahead for accepted_risk`;
  }
  return null;
}
