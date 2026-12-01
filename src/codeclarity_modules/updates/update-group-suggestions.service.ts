import { Injectable } from "@nestjs/common";
import { InjectDataSource } from "@nestjs/typeorm";
import { DataSource } from "typeorm";

import { AuthenticatedUser } from "src/base_modules/auth/auth.types";
import { OrganizationLoggerService } from "src/base_modules/organizations/log/organizationLogger.service";
import { ActionType } from "src/base_modules/organizations/log/orgAuditLog.types";
import { MemberRole } from "src/base_modules/organizations/memberships/orgMembership.types";
import { MembershipsRepository } from "src/base_modules/shared/repositories";
import {
  type PackageSourceRecord,
  sourceRepository,
} from "src/codeclarity_modules/vulnerability_instances/diff-links";

import { declaredDependencies } from "./declared-dependencies";
import { LANGUAGE_OF, packageKey } from "./published-versions";
import {
  suggestGroups,
  type SuggestionCandidate,
} from "./update-group-suggestions";
import type { UpdateGroupSuggestion } from "./update-group-suggestions.types";
import { UpdateGroupsService } from "./update-groups.service";
import { UpdateEcosystem } from "./updates.types";

/** Suggests update groups from declared packages and remembers dismissals; admins only. */
@Injectable()
export class UpdateGroupSuggestionsService {
  constructor(
    private readonly membershipsRepository: MembershipsRepository,
    private readonly organizationLogger: OrganizationLoggerService,
    private readonly groups: UpdateGroupsService,
    @InjectDataSource("codeclarity") private readonly dataSource: DataSource,
    @InjectDataSource("knowledge") private readonly knowledge: DataSource,
  ) {}

  /**
   * The organization's suggestions, largest first, minus dismissed ones.
   * @throws {NotAuthorized} if the user is not an admin of the organization
   */
  async list(
    orgId: string,
    user: AuthenticatedUser,
  ): Promise<UpdateGroupSuggestion[]> {
    await this.requireAdmin(orgId, user);
    const declared = await declaredDependencies(this.dataSource, orgId);
    const unique = new Map(
      declared.map((d) => [
        packageKey(d.ecosystem, d.name),
        { ecosystem: d.ecosystem, name: d.name },
      ]),
    );
    const repositories = await this.repositories([...unique.values()]);
    const candidates: SuggestionCandidate[] = [...unique].map(([key, p]) => ({
      ...p,
      repository: repositories.get(key) ?? null,
    }));
    const dismissed: { suggestion_key: string }[] = await this.dataSource.query(
      `SELECT suggestion_key FROM update_group_suggestion_dismissal WHERE "organizationId" = $1`,
      [orgId],
    );
    return suggestGroups(
      candidates,
      await this.groups.forOrganization(orgId),
      new Set(dismissed.map((d) => d.suggestion_key)),
    );
  }

  /**
   * Stops suggesting the given key to the organization; dismissing twice changes nothing.
   * @throws {NotAuthorized} if the user is not an admin of the organization
   */
  async dismiss(
    orgId: string,
    user: AuthenticatedUser,
    key: string,
  ): Promise<void> {
    await this.requireAdmin(orgId, user);
    const inserted: unknown[] = await this.dataSource.query(
      `INSERT INTO update_group_suggestion_dismissal ("organizationId", suggestion_key, "dismissedById", dismissed_on)
       VALUES ($1, $2, $3, now())
       ON CONFLICT ("organizationId", suggestion_key) DO NOTHING
       RETURNING id`,
      [orgId, key, user.userId],
    );
    if (inserted.length === 0) return;
    await this.organizationLogger.addAuditLog(
      ActionType.UpdateGroupSuggestionDismissed,
      `The user dismissed the update group suggestion ${key}`,
      orgId,
      user.userId,
    );
  }

  // The source repository URL of each package the knowledge data knows, by `packageKey`.
  private async repositories(
    wanted: { ecosystem: UpdateEcosystem; name: string }[],
  ): Promise<Map<string, string>> {
    const result = new Map<string, string>();
    if (wanted.length === 0) return result;
    const rows: {
      name: string;
      language: string;
      source: PackageSourceRecord["source"];
    }[] = await this.knowledge.query(
      `SELECT p.name, p.language, p.source
       FROM unnest($1::text[], $2::text[]) w(name, language)
       JOIN package p ON p.name = w.name AND p.language = w.language`,
      [wanted.map((p) => p.name), wanted.map((p) => LANGUAGE_OF[p.ecosystem])],
    );
    for (const row of rows) {
      const repository = sourceRepository({
        source: row.source,
        homepage: null,
      });
      if (!repository) continue;
      const ecosystem =
        row.language === "php"
          ? UpdateEcosystem.Packagist
          : UpdateEcosystem.Npm;
      result.set(packageKey(ecosystem, row.name), repository.url);
    }
    return result;
  }

  private async requireAdmin(
    orgId: string,
    user: AuthenticatedUser,
  ): Promise<void> {
    await this.membershipsRepository.hasRequiredRole(
      orgId,
      user.userId,
      MemberRole.ADMIN,
    );
  }
}
