import { Injectable } from "@nestjs/common";
import { InjectDataSource } from "@nestjs/typeorm";
import { DataSource } from "typeorm";

import { AuthenticatedUser } from "src/base_modules/auth/auth.types";
import { OrganizationLoggerService } from "src/base_modules/organizations/log/organizationLogger.service";
import { ActionType } from "src/base_modules/organizations/log/orgAuditLog.types";
import { MemberRole } from "src/base_modules/organizations/memberships/orgMembership.types";
import { MembershipsRepository } from "src/base_modules/shared/repositories";
import { EntityNotFound } from "src/types/error.types";

import { declaredDependencies } from "./declared-dependencies";
import { UpdateGroup } from "./update-group.entity";
import { claimConflict, type UpdateGroupRef } from "./update-group-patterns";
import {
  UpdateGroupNameTaken,
  UpdateGroupOverlap,
} from "./update-groups.errors";
import type { UpdateGroupBody, UpdateGroupView } from "./update-groups.types";

/** Creates, edits, deletes and reads the organization's update groups; admins only. */
@Injectable()
export class UpdateGroupsService {
  constructor(
    private readonly membershipsRepository: MembershipsRepository,
    private readonly organizationLogger: OrganizationLoggerService,
    @InjectDataSource("codeclarity") private readonly dataSource: DataSource,
  ) {}

  /**
   * The organization's groups, oldest first.
   * @throws {NotAuthorized} if the user is not an admin of the organization
   */
  async list(
    orgId: string,
    user: AuthenticatedUser,
  ): Promise<UpdateGroupView[]> {
    await this.requireAdmin(orgId, user);
    return this.dataSource.query(
      `SELECT g.id, g.name, g.patterns,
         CASE WHEN u.id IS NULL THEN NULL ELSE u.first_name || ' ' || u.last_name END AS created_by_name,
         g.created_on, g.updated_on
       FROM update_group g
       LEFT JOIN "user" u ON u.id = g."createdById"
       WHERE g."organizationId" = $1
       ORDER BY g.created_on, g.id`,
      [orgId],
    );
  }

  /**
   * Creates a group; suggestions are accepted through here too.
   * @throws {NotAuthorized} if the user is not an admin of the organization
   * @throws {UpdateGroupNameTaken} if another group has the name
   * @throws {UpdateGroupOverlap} if a pattern claims a package another group claims
   */
  async create(
    orgId: string,
    user: AuthenticatedUser,
    body: UpdateGroupBody,
  ): Promise<string> {
    await this.requireAdmin(orgId, user);
    await this.checkSave(orgId, body);
    const now = new Date();
    const repository = this.dataSource.getRepository(UpdateGroup);
    const group = await repository.save(
      repository.create({
        organization: { id: orgId },
        name: body.name,
        patterns: body.patterns,
        created_by: { id: user.userId },
        created_on: now,
        updated_on: now,
      }),
    );
    await this.organizationLogger.addAuditLog(
      ActionType.UpdateGroupCreated,
      `The User created the update group ${body.name} (${body.patterns.join(", ")}).`,
      orgId,
      user.userId,
    );
    return group.id;
  }

  /**
   * Saves a group's new name and patterns.
   * @throws {NotAuthorized} if the user is not an admin of the organization
   * @throws {EntityNotFound} if the organization has no such group
   * @throws {UpdateGroupNameTaken} if another group has the name
   * @throws {UpdateGroupOverlap} if a pattern claims a package another group claims
   */
  async update(
    orgId: string,
    groupId: string,
    user: AuthenticatedUser,
    body: UpdateGroupBody,
  ): Promise<void> {
    await this.requireAdmin(orgId, user);
    const group = await this.find(orgId, groupId);
    await this.checkSave(orgId, body, groupId);
    await this.dataSource.getRepository(UpdateGroup).update(groupId, {
      name: body.name,
      patterns: body.patterns,
      updated_on: new Date(),
    });
    const renamed = group.name === body.name ? "" : `, now ${body.name}`;
    await this.organizationLogger.addAuditLog(
      ActionType.UpdateGroupEdited,
      `The User edited the update group ${group.name}${renamed} (${body.patterns.join(", ")}).`,
      orgId,
      user.userId,
    );
  }

  /**
   * Deletes a group and its holds.
   * @throws {NotAuthorized} if the user is not an admin of the organization
   * @throws {EntityNotFound} if the organization has no such group
   */
  async delete(
    orgId: string,
    groupId: string,
    user: AuthenticatedUser,
  ): Promise<void> {
    await this.requireAdmin(orgId, user);
    const group = await this.find(orgId, groupId);
    await this.dataSource.getRepository(UpdateGroup).delete(groupId);
    await this.organizationLogger.addAuditLog(
      ActionType.UpdateGroupDeleted,
      `The User deleted the update group ${group.name}.`,
      orgId,
      user.userId,
    );
  }

  /** Every group of the organization, in the order packages are matched to them. */
  async forOrganization(orgId: string): Promise<UpdateGroupRef[]> {
    return this.dataSource.query(
      `SELECT id, name, patterns FROM update_group
       WHERE "organizationId" = $1 ORDER BY created_on, id`,
      [orgId],
    );
  }

  /**
   * The organization's group by id.
   * @throws {EntityNotFound} if the organization has no such group
   */
  async find(orgId: string, groupId: string): Promise<UpdateGroupRef> {
    const group = (await this.forOrganization(orgId)).find(
      (g) => g.id === groupId,
    );
    if (!group) throw new EntityNotFound();
    return group;
  }

  // Refuses a name another group has, and patterns claiming another group's packages.
  private async checkSave(
    orgId: string,
    body: UpdateGroupBody,
    except?: string,
  ): Promise<void> {
    const groups = await this.forOrganization(orgId);
    const lower = body.name.toLowerCase();
    if (groups.some((g) => g.id !== except && g.name.toLowerCase() === lower)) {
      throw new UpdateGroupNameTaken();
    }
    const declared = await declaredDependencies(this.dataSource, orgId);
    const conflict = claimConflict(body.patterns, groups, declared, except);
    if (conflict) {
      throw new UpdateGroupOverlap(conflict.package, conflict.group.name);
    }
  }

  /**
   * Refuses anyone but an admin of the organization; group suggestions share it.
   * @throws {NotAuthorized} if the user is not an admin of the organization
   */
  async requireAdmin(orgId: string, user: AuthenticatedUser): Promise<void> {
    await this.membershipsRepository.hasRequiredRole(
      orgId,
      user.userId,
      MemberRole.ADMIN,
    );
  }
}
