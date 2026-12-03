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
   * Records a project-scoped exception; any member may.
   * @throws {NotAuthorized} if the user is not a member of the organization
   * @throws {EntityNotFound} if the project is not one of the organization's
   */
  async create(
    orgId: string,
    user: AuthenticatedUser,
    body: CreateExceptionBody,
  ): Promise<string> {
    await this.membershipsRepository.hasRequiredRole(
      orgId,
      user.userId,
      MemberRole.USER,
    );
    await this.projectsRepository.doesProjectBelongToOrg(
      body.project_id,
      orgId,
    );
    const project = await this.projectsRepository.getProjectById(
      body.project_id,
    );

    const repository = this.dataSource.getRepository(VulnerabilityException);
    const exception = repository.create({
      organization: { id: orgId },
      project: { id: body.project_id },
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
    });
    await repository.save(exception);

    const justification = exception.justification
      ? ` (${exception.justification})`
      : "";
    const expiry = exception.expires_on
      ? `, until ${exception.expires_on.toISOString().slice(0, 10)}`
      : "";
    await this.organizationLogger.addAuditLog(
      ActionType.ExceptionCreated,
      `The User recorded ${targetText(body)} as ${KIND_TEXT[body.kind]}${justification} in project ${project.name}${expiry}. Statement: ${body.statement}`,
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
