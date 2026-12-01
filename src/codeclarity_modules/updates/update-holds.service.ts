import { Injectable } from "@nestjs/common";
import { InjectDataSource } from "@nestjs/typeorm";
import { DataSource } from "typeorm";

import { AuthenticatedUser } from "src/base_modules/auth/auth.types";
import { OrganizationLoggerService } from "src/base_modules/organizations/log/organizationLogger.service";
import { ActionType } from "src/base_modules/organizations/log/orgAuditLog.types";
import { MemberRole } from "src/base_modules/organizations/memberships/orgMembership.types";
import { MembershipsRepository } from "src/base_modules/shared/repositories";
import { EntityNotFound } from "src/types/error.types";

import { UpdateHold } from "./update-hold.entity";
import type { CreateUpdateHoldBody } from "./update-holds.types";
import { HoldBoundKind, type UpdateHoldView } from "./updates.types";

// How a hold reads in the audit log.
function holdText(
  hold: Pick<
    UpdateHoldView,
    "package" | "ecosystem" | "held_version" | "bound_kind" | "bound_date"
  >,
  projectName: string | null,
): string {
  const bound =
    hold.bound_kind === HoldBoundKind.Date
      ? `until ${hold.bound_date?.toISOString().slice(0, 10)}`
      : `bound: ${hold.bound_kind}`;
  const scope = projectName ? `in project ${projectName}` : "in every project";
  return `${hold.ecosystem} package ${hold.package} ${hold.held_version} ${scope} (${bound})`;
}

/** Places, lifts and reads the organization's holds on updates (ADR 0026). */
@Injectable()
export class UpdateHoldsService {
  constructor(
    private readonly membershipsRepository: MembershipsRepository,
    private readonly organizationLogger: OrganizationLoggerService,
    @InjectDataSource("codeclarity") private readonly dataSource: DataSource,
  ) {}

  /**
   * Places a hold; any member may.
   * @throws {NotAuthorized} if the user is not a member of the organization
   * @throws {EntityNotFound} if the project is not one of the organization's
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

    const hold = this.dataSource.getRepository(UpdateHold).create({
      organization: { id: orgId },
      project: body.project_id ? { id: body.project_id } : null,
      package_name: body.package,
      ecosystem: body.ecosystem,
      update_group_id: null,
      held_version: body.held_version,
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
      `The user placed a hold on ${holdText({ ...body, bound_date: hold.bound_date }, projectName)}: ${body.reason}`,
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
         h.held_version, h.bound_kind, h.bound_date, h.reason, h.external_url,
         CASE WHEN u.id IS NULL THEN NULL ELSE u.first_name || ' ' || u.last_name END AS created_by_name,
         h.created_on
       FROM update_hold h
       LEFT JOIN project p ON p.id = h."projectId"
       LEFT JOIN "user" u ON u.id = h."createdById"
       WHERE h."organizationId" = $1
       ORDER BY h.created_on`,
      [orgId],
    );
    return rows;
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
