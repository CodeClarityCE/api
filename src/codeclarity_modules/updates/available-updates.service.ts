import { Injectable } from "@nestjs/common";
import { InjectDataSource } from "@nestjs/typeorm";
import { DataSource } from "typeorm";

import { AuthenticatedUser } from "src/base_modules/auth/auth.types";
import { MemberRole } from "src/base_modules/organizations/memberships/orgMembership.types";
import { MembershipsRepository } from "src/base_modules/shared/repositories";
import { RemediationsService } from "src/codeclarity_modules/remediations/remediations.service";

import { declaredDependencies } from "./declared-dependencies";
import { packageKey, publishedVersions } from "./published-versions";
import { loadUpdateDetails } from "./update-details";
import { compareRows, updateRows, type WorkspaceUpdate } from "./update-rows";
import {
  staleProjects,
  versionsFetchedOn,
  withSignals,
} from "./update-signals";
import { updateTargets } from "./update-targets";
import type {
  AvailableUpdatesList,
  AvailableUpdatesQuery,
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
    private readonly remediations: RemediationsService,
  ) {}

  /**
   * The eligible updates of the organization's projects, newest eligibility first.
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
    const [versions, minimumAge, stale, versionsAsOf] = await Promise.all([
      publishedVersions(this.knowledge, declared),
      this.minimumReleaseAge(orgId),
      staleProjects(this.dataSource, orgId),
      versionsFetchedOn(this.knowledge, declared),
    ]);
    const now = new Date();
    const items: WorkspaceUpdate[] = declared.flatMap((dependency) =>
      updateTargets(
        dependency.version,
        versions.get(packageKey(dependency.ecosystem, dependency.name)) ?? [],
        minimumAge(dependency.project_id),
        now,
      ).map((target) => ({ dependency, target })),
    );

    const describe = await loadUpdateDetails(
      this.knowledge,
      this.remediations,
      orgId,
      items,
    );
    const rows = withSignals(
      updateRows(items, describe),
      declared,
      stale,
      now,
    ).sort(compareRows);
    return {
      rows: query.limit ? rows.slice(0, query.limit) : rows,
      versions_as_of: versionsAsOf,
    };
  }

  /** The minimum release age in days that applies to each project of the organization. */
  private async minimumReleaseAge(
    orgId: string,
  ): Promise<(projectId: string) => number> {
    const [org]: { days: number }[] = await this.dataSource.query(
      `SELECT minimum_release_age_days AS days FROM organization WHERE id = $1`,
      [orgId],
    );
    const days = org?.days ?? 2;
    return () => days;
  }
}
