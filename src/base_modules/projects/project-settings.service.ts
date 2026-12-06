import { Injectable } from "@nestjs/common";

import { AuthenticatedUser } from "src/base_modules/auth/auth.types";
import { OrganizationLoggerService } from "src/base_modules/organizations/log/organizationLogger.service";
import { ActionType } from "src/base_modules/organizations/log/orgAuditLog.types";
import { MemberRole } from "src/base_modules/organizations/memberships/orgMembership.types";
import {
  MembershipsRepository,
  ProjectsRepository,
} from "src/base_modules/shared/repositories";
import {
  AiScansService,
  HOSTED_NOT_ALLOWED,
} from "src/codeclarity_modules/ai_scans/ai-scans.service";

import type { ProjectSettingsUpdateBody } from "./project-settings";

// How the audit log names a project's minimum release age.
const ageLabel = (days: number | null): string =>
  days === null ? "the organization's age" : `${days} days`;

@Injectable()
export class ProjectSettingsService {
  constructor(
    private readonly memberships: MembershipsRepository,
    private readonly projects: ProjectsRepository,
    private readonly organizationLogger: OrganizationLoggerService,
    private readonly aiScans: AiScansService,
  ) {}

  /**
   * Changes a project's settings.
   * @throws {NotAuthorized} if the user is not an admin of the organization
   * @throws {EntityNotFound} if the project is not in the organization
   */
  async update(
    orgId: string,
    projectId: string,
    body: ProjectSettingsUpdateBody,
    user: AuthenticatedUser,
  ): Promise<void> {
    await this.memberships.hasRequiredRole(
      orgId,
      user.userId,
      MemberRole.ADMIN,
    );
    await this.projects.doesProjectBelongToOrg(projectId, orgId);
    const project = await this.projects.getProjectById(projectId);

    const previous = project.minimum_release_age_days;
    const next = body.minimum_release_age_days;
    const ageChanged = next !== undefined && next !== previous;
    const allowHosted = body.allow_hosted_ai_scans;
    const hostedChanged =
      allowHosted !== undefined &&
      allowHosted !== project.allow_hosted_ai_scans;
    if (!ageChanged && !hostedChanged) return;

    if (ageChanged) project.minimum_release_age_days = next;
    if (hostedChanged) project.allow_hosted_ai_scans = allowHosted;
    await this.projects.saveProject(project);
    if (ageChanged) {
      await this.organizationLogger.addAuditLog(
        ActionType.ProjectMinimumReleaseAgeChanged,
        `The User changed the minimum release age of project ${project.name} from ${ageLabel(previous)} to ${ageLabel(next)}.`,
        orgId,
        user.userId,
      );
    }
    if (!hostedChanged) return;
    await this.organizationLogger.addAuditLog(
      ActionType.ProjectHostedAiScansChanged,
      allowHosted
        ? `The User allowed AI scans on hosted endpoints for project ${project.name}.`
        : `The User disallowed AI scans on hosted endpoints for project ${project.name}.`,
      orgId,
      user.userId,
    );
    if (!allowHosted) {
      await this.aiScans.stopProjectHostedScans(
        projectId,
        HOSTED_NOT_ALLOWED,
        user,
      );
    }
  }
}
