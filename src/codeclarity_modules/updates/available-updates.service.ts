import { Injectable } from "@nestjs/common";
import { InjectDataSource } from "@nestjs/typeorm";
import { DataSource } from "typeorm";

import { AuthenticatedUser } from "src/base_modules/auth/auth.types";
import { MemberRole } from "src/base_modules/organizations/memberships/orgMembership.types";
import { DEFAULT_MINIMUM_RELEASE_AGE_DAYS } from "src/base_modules/organizations/organization.entity";
import { MembershipsRepository } from "src/base_modules/shared/repositories";
import { RemediationsService } from "src/codeclarity_modules/remediations/remediations.service";

import { declaredDependencies } from "./declared-dependencies";
import { packageKey, publishedVersions } from "./published-versions";
import {
  dependencyUpdates,
  tabItems,
  tabOrder,
  tabRows,
  tooNewSummary,
} from "./tab-updates";
import { loadUpdateDetails } from "./update-details";
import { groupOf } from "./update-group-patterns";
import { UpdateGroupsService } from "./update-groups.service";
import { UpdateHoldsService } from "./update-holds.service";
import { updateRows, type WorkspaceUpdate } from "./update-rows";
import {
  staleProjects,
  versionsFetchedOn,
  withSignals,
} from "./update-signals";
import {
  type AvailableUpdate,
  type AvailableUpdatesList,
  type AvailableUpdatesQuery,
  UpdatesTab,
} from "./updates.types";

/**
 * Computes the organization's available updates on every request, from each project's
 * current analysis and the knowledge package versions. Nothing about an update is stored.
 */
@Injectable()
export class AvailableUpdatesService {
  constructor(
    private readonly membershipsRepository: MembershipsRepository,
    @InjectDataSource("codeclarity") private readonly dataSource: DataSource,
    @InjectDataSource("knowledge") private readonly knowledge: DataSource,
    private readonly holds: UpdateHoldsService,
    private readonly remediations: RemediationsService,
    private readonly groups: UpdateGroupsService,
  ) {}

  /**
   * The updates of the organization's projects in the requested tab, in that tab's order.
   * @throws {NotAuthorized} if the user is not a member of the organization
   */
  async list(
    orgId: string,
    user: AuthenticatedUser,
    query: AvailableUpdatesQuery,
  ): Promise<AvailableUpdatesList> {
    await this.membershipsRepository.hasRequiredRoleFor(
      orgId,
      user,
      MemberRole.USER,
    );

    const declared = await declaredDependencies(
      this.dataSource,
      orgId,
      query.project_id,
    );
    const [versions, minimumAge, stale, versionsAsOf, holds, groups] =
      await Promise.all([
        publishedVersions(this.knowledge, declared),
        this.minimumReleaseAge(orgId),
        staleProjects(this.dataSource, orgId),
        versionsFetchedOn(this.knowledge, declared),
        this.holds.forOrganization(orgId),
        this.groups.forOrganization(orgId),
      ]);
    const now = new Date();
    const updates: WorkspaceUpdate[] = declared.flatMap((dependency) =>
      dependencyUpdates(
        dependency,
        versions.get(packageKey(dependency.ecosystem, dependency.name)) ?? [],
        minimumAge(dependency.project_id),
        now,
        groupOf(groups, dependency),
      ),
    );
    const selected = tabItems(query.tab, updates, holds, now);

    const describe = await loadUpdateDetails(
      this.knowledge,
      this.remediations,
      orgId,
      [...selected.free, ...[...selected.held.values()].flat()],
    );
    const build = (some: WorkspaceUpdate[]): AvailableUpdate[] =>
      withSignals(updateRows(some, describe), declared, stale, now);
    const rows = tabRows(selected, build).sort(tabOrder(query.tab));
    return {
      rows: query.limit ? rows.slice(0, query.limit) : rows,
      versions_as_of: versionsAsOf,
      ...tooNewSummary(tabItems(UpdatesTab.TooNew, updates, holds, now).free),
    };
  }

  /** The minimum release age in days of each project: its override, else the organization's. */
  private async minimumReleaseAge(
    orgId: string,
  ): Promise<(projectId: string) => number> {
    const [org]: { days: number }[] = await this.dataSource.query(
      `SELECT minimum_release_age_days AS days FROM organization WHERE id = $1`,
      [orgId],
    );
    const overrides: { id: string; days: number }[] =
      await this.dataSource.query(
        `SELECT p.id, p.minimum_release_age_days AS days
         FROM project p
         JOIN organization_projects_project op ON op."projectId" = p.id
         WHERE op."organizationId" = $1 AND p.minimum_release_age_days IS NOT NULL`,
        [orgId],
      );
    const days = org?.days ?? DEFAULT_MINIMUM_RELEASE_AGE_DAYS;
    const byProject = new Map(overrides.map((o) => [o.id, o.days]));
    return (projectId) => byProject.get(projectId) ?? days;
  }
}
