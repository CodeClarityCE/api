import { Injectable } from "@nestjs/common";
import { InjectDataSource } from "@nestjs/typeorm";
import { DataSource } from "typeorm";

import { AuthenticatedUser } from "src/base_modules/auth/auth.types";
import { OrganizationLoggerService } from "src/base_modules/organizations/log/organizationLogger.service";
import { ActionType } from "src/base_modules/organizations/log/orgAuditLog.types";
import { MemberRole } from "src/base_modules/organizations/memberships/orgMembership.types";
import {
  MembershipsRepository,
  ProjectsRepository,
} from "src/base_modules/shared/repositories";
import type { TypedPaginatedData } from "src/types/pagination.types";
import { paginatedData } from "src/utils/pagination";

import {
  type CreateExceptionBody,
  ExceptionKind,
  type ExceptionView,
} from "./exception.types";
import { ExceptionAlreadyExists } from "./exceptions.errors";
import { VulnerabilityException } from "./vulnerability-exception.entity";

const KIND_TEXT: Record<ExceptionKind, string> = {
  [ExceptionKind.NotAffected]: "not affected",
  [ExceptionKind.FalsePositive]: "a false positive",
  [ExceptionKind.AcceptedRisk]: "an accepted risk",
};

// What an exception covers, as the audit log words it.
function targetText(
  body: Pick<CreateExceptionBody, "vulnerability_id" | "package" | "version">,
): string {
  if (!body.package) return body.vulnerability_id;
  const pkg = body.version ? `${body.package} ${body.version}` : body.package;
  return `${body.vulnerability_id} in ${pkg}`;
}

// First key of the advisory lock that serializes creations per organization.
const DUPLICATE_LOCK_CLASS = 455_001;

const iso = (column: string): string =>
  `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

/** Records and reads the organization's vulnerability exceptions (ADR 0028). */
@Injectable()
export class ExceptionsService {
  constructor(
    private readonly membershipsRepository: MembershipsRepository,
    private readonly projectsRepository: ProjectsRepository,
    private readonly organizationLogger: OrganizationLoggerService,
    @InjectDataSource("codeclarity") private readonly dataSource: DataSource,
  ) {}

  /**
   * Records an exception. Any member may record a project-scoped not-affected
   * or false-positive one; accepted risk and organization-wide ones need ADMIN.
   * @throws {NotAuthorized} if the user's role does not allow this exception
   * @throws {EntityNotFound} if the project is not one of the organization's
   * @throws {ExceptionAlreadyExists} if an active exception has the same scope, vulnerability, package and version
   */
  async create(
    orgId: string,
    user: AuthenticatedUser,
    body: CreateExceptionBody,
  ): Promise<string> {
    const needsAdmin =
      body.kind === ExceptionKind.AcceptedRisk || body.project_id === null;
    await this.membershipsRepository.hasRequiredRole(
      orgId,
      user.userId,
      needsAdmin ? MemberRole.ADMIN : MemberRole.USER,
    );
    let where = "in every project";
    if (body.project_id !== null) {
      await this.projectsRepository.doesProjectBelongToOrg(
        body.project_id,
        orgId,
      );
      const project = await this.projectsRepository.getProjectById(
        body.project_id,
      );
      where = `in project ${project.name}`;
    }

    const exception = await this.dataSource.transaction(async (manager) => {
      // Serializes creations in the organization so two requests cannot both pass the duplicate check.
      await manager.query(
        `SELECT pg_advisory_xact_lock(${DUPLICATE_LOCK_CLASS}, hashtext($1))`,
        [orgId],
      );
      const existing: { id: string }[] = await manager.query(
        `SELECT id FROM vulnerability_exception
         WHERE "organizationId" = $1
           AND "projectId" IS NOT DISTINCT FROM $2
           AND upper(vulnerability_id) = upper($3)
           AND package IS NOT DISTINCT FROM $4
           AND ecosystem IS NOT DISTINCT FROM $5
           AND version IS NOT DISTINCT FROM $6
           AND ended_on IS NULL
           AND (expires_on IS NULL OR expires_on > now())
         ORDER BY created_on
         LIMIT 1`,
        [
          orgId,
          body.project_id,
          body.vulnerability_id,
          body.package ?? null,
          body.ecosystem ?? null,
          body.version ?? null,
        ],
      );
      if (existing[0]) throw new ExceptionAlreadyExists(existing[0].id);

      const repository = manager.getRepository(VulnerabilityException);
      return repository.save(
        repository.create({
          organization: { id: orgId },
          project: body.project_id === null ? null : { id: body.project_id },
          vulnerability_id: body.vulnerability_id,
          package: body.package ?? null,
          ecosystem: body.ecosystem ?? null,
          version: body.version ?? null,
          kind: body.kind,
          justification:
            body.kind === ExceptionKind.NotAffected
              ? (body.justification ?? null)
              : null,
          statement: body.statement,
          external_url: body.external_url ?? null,
          expires_on: body.expires_on ?? null,
          created_by: { id: user.userId },
          ended_on: null,
          end_reason: null,
        }),
      );
    });

    const justification = exception.justification
      ? ` (${exception.justification})`
      : "";
    const expiry = exception.expires_on
      ? `, until ${exception.expires_on.toISOString().slice(0, 10)}`
      : "";
    await this.organizationLogger.addAuditLog(
      ActionType.ExceptionCreated,
      `The User recorded ${targetText(body)} as ${KIND_TEXT[body.kind]}${justification} ${where}${expiry}. Statement: ${body.statement}`,
      orgId,
      user.userId,
    );
    return exception.id;
  }

  /**
   * The organization's exceptions, newest first.
   * @throws {NotAuthorized} if the user is not a member of the organization
   */
  async list(
    orgId: string,
    user: AuthenticatedUser,
    page: number,
    entriesPerPage: number,
  ): Promise<TypedPaginatedData<ExceptionView>> {
    await this.membershipsRepository.hasRequiredRole(
      orgId,
      user.userId,
      MemberRole.USER,
    );
    const rows: (ExceptionView & { total: string })[] =
      await this.dataSource.query(
        `SELECT e.id, e."projectId" AS project_id, p.name AS project_name,
           e.vulnerability_id, e.package, e.ecosystem, e.version, e.kind,
           e.justification, e.statement, e.external_url,
           ${iso("e.expires_on")} AS expires_on,
           CASE WHEN u.id IS NULL THEN NULL ELSE u.first_name || ' ' || u.last_name END AS created_by_name,
           ${iso("e.created_on")} AS created_on, ${iso("e.updated_on")} AS updated_on,
           ${iso("e.ended_on")} AS ended_on, e.end_reason,
           COUNT(*) OVER () AS total
         FROM vulnerability_exception e
         LEFT JOIN project p ON p.id = e."projectId"
         LEFT JOIN "user" u ON u.id = e."createdById"
         WHERE e."organizationId" = $1
         ORDER BY e.created_on DESC, e.id
         LIMIT $2 OFFSET $3`,
        [orgId, entriesPerPage, page * entriesPerPage],
      );
    const total = Number(rows[0]?.total ?? 0);
    return paginatedData(
      rows.map(({ total: _total, ...row }) => row),
      total,
      { currentPage: page, entriesPerPage },
    );
  }
}
