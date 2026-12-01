import { Injectable } from "@nestjs/common";
import { InjectDataSource } from "@nestjs/typeorm";
import { DataSource } from "typeorm";

import { AuthenticatedUser } from "src/base_modules/auth/auth.types";
import { OrganizationLoggerService } from "src/base_modules/organizations/log/organizationLogger.service";
import { ActionType } from "src/base_modules/organizations/log/orgAuditLog.types";
import { MemberRole } from "src/base_modules/organizations/memberships/orgMembership.types";
import { MembershipsRepository } from "src/base_modules/shared/repositories";
import { EntityNotFound } from "src/types/error.types";

import { groupOf, type UpdateGroupRef } from "./update-group-patterns";
import { UpdateGroupMemberHold } from "./update-groups.errors";
import { UpdateGroupsService } from "./update-groups.service";
import { UpdateHold } from "./update-hold.entity";
import type { CreateUpdateHoldBody } from "./update-holds.types";
import {
  type HeldMemberVersion,
  HoldBoundKind,
  type UpdateHoldView,
} from "./updates.types";

// How a hold reads in the audit log.
function holdText(
  hold: Pick<
    UpdateHoldView,
    | "package"
    | "ecosystem"
    | "update_group_name"
    | "held_version"
    | "held_versions"
    | "bound_kind"
    | "bound_date"
  >,
  projectName: string | null,
): string {
  const bound =
    hold.bound_kind === HoldBoundKind.Date
      ? `until ${hold.bound_date?.toISOString().slice(0, 10)}`
      : `bound: ${hold.bound_kind}`;
  const scope = projectName ? `in project ${projectName}` : "in every project";
  const target = hold.held_versions
    ? `update group ${hold.update_group_name} (${hold.held_versions.map((m) => `${m.package} ${m.version}`).join(", ")})`
    : `${hold.ecosystem} package ${hold.package} ${hold.held_version}`;
  return `${target} ${scope} (${bound})`;
}

// A group hold's member versions, by package.
function sortedMembers(members: HeldMemberVersion[]): HeldMemberVersion[] {
  return members
    .map(({ package: name, ecosystem, version }) => ({
      package: name,
      ecosystem,
      version,
    }))
    .sort(
      (a, b) =>
        a.package.localeCompare(b.package) ||
        a.ecosystem.localeCompare(b.ecosystem),
    );
}

/** Places, lifts and reads the organization's holds on updates (ADR 0026). */
@Injectable()
export class UpdateHoldsService {
  constructor(
    private readonly membershipsRepository: MembershipsRepository,
    private readonly organizationLogger: OrganizationLoggerService,
    @InjectDataSource("codeclarity") private readonly dataSource: DataSource,
    private readonly groups: UpdateGroupsService,
  ) {}

  /**
   * Places a hold; any member may.
   * @throws {NotAuthorized} if the user is not a member of the organization
   * @throws {EntityNotFound} if the project or update group is not one of the organization's
   * @throws {UpdateGroupMemberHold} if the package belongs to an update group
   */
  async create(
    orgId: string,
    user: AuthenticatedUser,
    body: CreateUpdateHoldBody,
  ): Promise<string> {
    await this.membershipsRepository.hasRequiredRole(
      orgId,
      user.userId,
      MemberRole.USER,
    );
    const projectName = body.project_id
      ? await this.projectName(orgId, body.project_id)
      : null;
    const group = await this.heldGroup(orgId, body);
    const heldVersions = group ? sortedMembers(body.held_versions ?? []) : null;

    const hold = this.dataSource.getRepository(UpdateHold).create({
      organization: { id: orgId },
      project: body.project_id ? { id: body.project_id } : null,
      package_name: group ? null : (body.package ?? null),
      ecosystem: group ? null : (body.ecosystem ?? null),
      update_group_id: group?.id ?? null,
      held_version: group ? null : (body.held_version ?? null),
      held_versions: heldVersions,
      bound_kind: body.bound_kind,
      bound_date:
        body.bound_kind === HoldBoundKind.Date
          ? (body.bound_date ?? null)
          : null,
      reason: body.reason,
      external_url: body.external_url ?? null,
      created_by: { id: user.userId },
      created_on: new Date(),
    });
    await this.dataSource.getRepository(UpdateHold).save(hold);

    await this.organizationLogger.addAuditLog(
      ActionType.UpdateHoldPlaced,
      `The user placed a hold on ${holdText(
        {
          package: hold.package_name,
          ecosystem: hold.ecosystem,
          update_group_name: group?.name ?? null,
          held_version: hold.held_version,
          held_versions: heldVersions,
          bound_kind: body.bound_kind,
          bound_date: hold.bound_date,
        },
        projectName,
      )}: ${body.reason}`,
      orgId,
      user.userId,
    );
    return hold.id;
  }

  /**
   * Lifts a hold, which deletes it; any member may.
   * @throws {NotAuthorized} if the user is not a member of the organization
   * @throws {EntityNotFound} if the organization has no such hold
   */
  async lift(
    orgId: string,
    holdId: string,
    user: AuthenticatedUser,
  ): Promise<void> {
    await this.membershipsRepository.hasRequiredRole(
      orgId,
      user.userId,
      MemberRole.USER,
    );
    const hold = (await this.forOrganization(orgId)).find(
      (h) => h.id === holdId,
    );
    if (!hold) throw new EntityNotFound();

    await this.dataSource.query(`DELETE FROM update_hold WHERE id = $1`, [
      holdId,
    ]);
    await this.organizationLogger.addAuditLog(
      ActionType.UpdateHoldLifted,
      `The user lifted the hold on ${holdText(hold, hold.project_name)}`,
      orgId,
      user.userId,
    );
  }

  /** Every hold of the organization, whether or not its bound has passed. */
  async forOrganization(orgId: string): Promise<UpdateHoldView[]> {
    const rows: (Omit<UpdateHoldView, "bound_date"> & {
      bound_date: Date | null;
    })[] = await this.dataSource.query(
      `SELECT h.id, h."projectId" AS project_id, p.name AS project_name,
         h.package_name AS package, h.ecosystem, h."updateGroupId" AS update_group_id,
         g.name AS update_group_name, h.held_version, h.held_versions, h.bound_kind, h.bound_date, h.reason, h.external_url,
         CASE WHEN u.id IS NULL THEN NULL ELSE u.first_name || ' ' || u.last_name END AS created_by_name,
         h.created_on
       FROM update_hold h
       LEFT JOIN project p ON p.id = h."projectId"
       LEFT JOIN update_group g ON g.id = h."updateGroupId"
       LEFT JOIN "user" u ON u.id = h."createdById"
       WHERE h."organizationId" = $1
       ORDER BY h.created_on`,
      [orgId],
    );
    return rows;
  }

  // The group a hold names; refuses a package hold on a group's member.
  private async heldGroup(
    orgId: string,
    body: CreateUpdateHoldBody,
  ): Promise<UpdateGroupRef | null> {
    if (body.update_group_id) {
      return this.groups.find(orgId, body.update_group_id);
    }
    const claimed = groupOf(await this.groups.forOrganization(orgId), {
      ecosystem: body.ecosystem!,
      name: body.package!,
    });
    if (claimed) throw new UpdateGroupMemberHold(body.package!, claimed.name);
    return null;
  }

  // The project's name, when the organization has it.
  private async projectName(orgId: string, projectId: string): Promise<string> {
    const [project]: { name: string }[] = await this.dataSource.query(
      `SELECT p.name FROM project p
       JOIN organization_projects_project op ON op."projectId" = p.id
       WHERE op."organizationId" = $1 AND p.id = $2`,
      [orgId, projectId],
    );
    if (!project) throw new EntityNotFound();
    return project.name;
  }
}
