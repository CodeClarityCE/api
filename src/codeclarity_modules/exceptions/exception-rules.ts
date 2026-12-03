import { MemberRole } from "src/base_modules/organizations/memberships/orgMembership.types";

import { ExceptionKind } from "./exception.types";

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
