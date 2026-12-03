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
import { EntityNotFound, ValidationFailed } from "src/types/error.types";
import type { TypedPaginatedData } from "src/types/pagination.types";
import { paginatedData } from "src/utils/pagination";

import { TicketInstanceSync } from "../tickets/automation/ticket-instance-sync.service";
import { currentAnalysesSql } from "../vulnerability_instances/current-analysis";

import {
  type CreateExceptionBody,
  type EditExceptionBody,
  ExceptionEndReason,
  ExceptionKind,
  type ExceptionsQuery,
  ExceptionState,
  type ExceptionView,
} from "./exception.types";
import { EXCEPTION_COVERS_SQL } from "./exception-match";
import { expiryProblem, roleNeededFor } from "./exception-rules";
import { ExceptionAlreadyExists, ExceptionEnded } from "./exceptions.errors";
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

/** What an existing exception records, and where, as the audit log words it. */
export function describe(
  exception: Pick<
    VulnerabilityException,
    "vulnerability_id" | "package" | "version" | "kind"
  > & { project?: { name: string } | null },
): string {
  const where = exception.project
    ? `in project ${exception.project.name}`
    : "in every project";
  return `${targetText(exception)} as ${KIND_TEXT[exception.kind]} ${where}`;
}

// Condition on an unaliased vulnerability_exception row still applying now.
const ACTIVE_SQL = `ended_on IS NULL AND (expires_on IS NULL OR expires_on > now())`;

// Exception `e` has passed its expiry, whether or not the sweep has ended it yet.
const EXPIRED_SQL = `(e.ended_on IS NULL AND e.expires_on <= now())`;

// When exception `e` ended; reads do not wait for the sweep to end an expired one.
const ENDED_ON_SQL = `COALESCE(e.ended_on, CASE WHEN ${EXPIRED_SQL} THEN e.expires_on END)`;

const STATE_SQL: Record<ExceptionState, string> = {
  [ExceptionState.Active]: `${ENDED_ON_SQL} IS NULL`,
  [ExceptionState.Ended]: `${ENDED_ON_SQL} IS NOT NULL`,
  [ExceptionState.All]: "TRUE",
};

// Conditions on exception `e` for the list's filters.
function listConditions(
  query: ExceptionsQuery,
  bind: (value: unknown) => string,
): string {
  const conditions = [STATE_SQL[query.state]];
  if (query.kind?.length) {
    conditions.push(`e.kind = ANY(${bind(query.kind)}::varchar[])`);
  }
  if (query.project?.length) {
    conditions.push(
      `(e."projectId" IS NULL OR e."projectId" = ANY(${bind(query.project)}::uuid[]))`,
    );
  }
  if (query.expiring_within_days !== undefined) {
    conditions.push(
      `e.expires_on > now() AND e.expires_on <= now() + make_interval(days => ${bind(query.expiring_within_days)}::int)`,
    );
  }
  if (query.vulnerability_id) {
    conditions.push(
      `position(upper(${bind(query.vulnerability_id)}) in upper(e.vulnerability_id)) > 0`,
    );
  }
  if (query.package) {
    conditions.push(
      `position(upper(${bind(query.package)}) in upper(e.package)) > 0`,
    );
  }
  return conditions.join(" AND ");
}

const userName = (alias: string): string =>
  `CASE WHEN ${alias}.id IS NULL THEN NULL ELSE ${alias}.first_name || ' ' || ${alias}.last_name END`;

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
    private readonly ticketSync: TicketInstanceSync,
    @InjectDataSource("codeclarity") private readonly dataSource: DataSource,
  ) {}

  /**
   * Records an exception; roleNeededFor says who may: any member for a
   * project-scoped not-affected or false-positive one, ADMIN for the rest.
   * @throws {NotAuthorized} if the user's role does not allow this exception
   * @throws {EntityNotFound} if the project is not one of the organization's
   * @throws {ExceptionAlreadyExists} if an active exception has the same scope, vulnerability, package and version
   */
  async create(
    orgId: string,
    user: AuthenticatedUser,
    body: CreateExceptionBody,
  ): Promise<string> {
    await this.membershipsRepository.hasRequiredRole(
      orgId,
      user.userId,
      roleNeededFor(body.kind, body.project_id),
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
    await this.ticketSync.syncCurrentAnalyses(orgId, body.project_id);
    return exception.id;
  }

  /**
   * Ends an active exception now, so its instances are shown again on the next read.
   * @throws {NotAuthorized} if the user's role may not create this exception
   * @throws {EntityNotFound} if the organization has no such exception
   * @throws {ExceptionEnded} if it was already revoked or has expired
   */
  async revoke(
    orgId: string,
    exceptionId: string,
    user: AuthenticatedUser,
  ): Promise<void> {
    const exception = await this.authorizedException(orgId, exceptionId, user);
    const [, ended] = await this.dataSource.query<[unknown, number]>(
      `UPDATE vulnerability_exception
         SET ended_on = now(), end_reason = '${ExceptionEndReason.Revoked}', "endedById" = $2, updated_on = now()
       WHERE id = $1 AND ${ACTIVE_SQL}`,
      [exceptionId, user.userId],
    );
    if (ended === 0) throw new ExceptionEnded();
    await this.organizationLogger.addAuditLog(
      ActionType.ExceptionRevoked,
      `The User revoked the exception recording ${describe(exception)}.`,
      orgId,
      user.userId,
    );
    await this.ticketSync.syncCurrentAnalyses(
      orgId,
      exception.project?.id ?? null,
    );
  }

  /**
   * Changes an active exception's statement, link or expiry, under the rules of creation.
   * @throws {ValidationFailed} if the expiry is refused for its kind
   * @throws {NotAuthorized} if the user's role may not create this exception
   * @throws {EntityNotFound} if the organization has no such exception
   * @throws {ExceptionEnded} if it was revoked or has expired
   */
  async edit(
    orgId: string,
    exceptionId: string,
    user: AuthenticatedUser,
    body: EditExceptionBody,
  ): Promise<void> {
    const exception = await this.authorizedException(orgId, exceptionId, user);
    if (body.expires_on !== undefined) {
      const problem = expiryProblem(exception.kind, body.expires_on);
      if (problem) {
        throw new ValidationFailed([
          {
            property: "expires_on",
            constraints: { expiry: problem },
            children: [],
          },
        ]);
      }
    }
    const params: unknown[] = [exceptionId];
    const changes: string[] = [];
    const described: string[] = [];
    const set = (column: string, value: unknown): void => {
      params.push(value);
      changes.push(`${column} = $${params.length}`);
    };
    if (body.statement !== undefined) {
      set("statement", body.statement);
      described.push(`statement "${body.statement}"`);
    }
    if (body.external_url !== undefined) {
      set("external_url", body.external_url);
      described.push(
        body.external_url ? `link ${body.external_url}` : "no link",
      );
    }
    if (body.expires_on !== undefined) {
      set("expires_on", body.expires_on);
      described.push(
        body.expires_on
          ? `expiry ${body.expires_on.toISOString().slice(0, 10)}`
          : "no expiry",
      );
    }
    if (changes.length === 0) return;
    const [, edited] = await this.dataSource.query<[unknown, number]>(
      `UPDATE vulnerability_exception SET ${changes.join(", ")}, updated_on = now()
       WHERE id = $1 AND ${ACTIVE_SQL}`,
      params,
    );
    if (edited === 0) throw new ExceptionEnded();
    await this.organizationLogger.addAuditLog(
      ActionType.ExceptionEdited,
      `The User edited the exception recording ${describe(exception)}: ${described.join(", ")}.`,
      orgId,
      user.userId,
    );
    await this.ticketSync.syncCurrentAnalyses(
      orgId,
      exception.project?.id ?? null,
    );
  }

  /**
   * Loads one of the organization's exceptions once the user's role may create it.
   * @throws {NotAuthorized} if the user is not a member or their role is too weak
   * @throws {EntityNotFound} if the organization has no such exception
   */
  private async authorizedException(
    orgId: string,
    exceptionId: string,
    user: AuthenticatedUser,
  ): Promise<VulnerabilityException> {
    await this.membershipsRepository.hasRequiredRole(
      orgId,
      user.userId,
      MemberRole.USER,
    );
    const exception = await this.dataSource
      .getRepository(VulnerabilityException)
      .findOne({
        where: { id: exceptionId, organization: { id: orgId } },
        relations: { project: true },
      });
    if (!exception) throw new EntityNotFound();
    await this.membershipsRepository.hasRequiredRole(
      orgId,
      user.userId,
      roleNeededFor(exception.kind, exception.project?.id ?? null),
    );
    return exception;
  }

  /**
   * The organization's exceptions the query keeps, newest first.
   * @throws {NotAuthorized} if the user is not a member of the organization
   */
  async list(
    orgId: string,
    user: AuthenticatedUser,
    query: ExceptionsQuery,
  ): Promise<TypedPaginatedData<ExceptionView>> {
    await this.membershipsRepository.hasRequiredRole(
      orgId,
      user.userId,
      MemberRole.USER,
    );
    const params: unknown[] = [orgId];
    const bind = (value: unknown): string => {
      params.push(value);
      return `$${params.length}`;
    };
    const conditions = listConditions(query, bind);
    const limit = bind(query.entries_per_page);
    const offset = bind(query.page * query.entries_per_page);
    const rows: (ExceptionView & { total: string })[] =
      await this.dataSource.query(
        `WITH current_analysis AS MATERIALIZED (${currentAnalysesSql("$1")})
         SELECT e.id, e."projectId" AS project_id, p.name AS project_name,
           e.vulnerability_id, e.package, e.ecosystem, e.version, e.kind,
           e.justification, e.statement, e.external_url,
           ${iso("e.expires_on")} AS expires_on,
           ${userName("u")} AS created_by_name,
           ${iso("e.created_on")} AS created_on, ${iso("e.updated_on")} AS updated_on,
           ${iso(ENDED_ON_SQL)} AS ended_on,
           COALESCE(e.end_reason, CASE WHEN ${EXPIRED_SQL} THEN '${ExceptionEndReason.Expired}' END) AS end_reason,
           ${userName("ender")} AS ended_by_name,
           (SELECT COUNT(*)::int FROM vulnerability_instance i
              JOIN current_analysis c ON c.id = i."analysisId"
              WHERE ${EXCEPTION_COVERS_SQL}) AS matched_instance_count,
           COUNT(*) OVER () AS total
         FROM vulnerability_exception e
         LEFT JOIN project p ON p.id = e."projectId"
         LEFT JOIN "user" u ON u.id = e."createdById"
         LEFT JOIN "user" ender ON ender.id = e."endedById"
         WHERE e."organizationId" = $1 AND ${conditions}
         ORDER BY e.created_on DESC, e.id
         LIMIT ${limit} OFFSET ${offset}`,
        params,
      );
    const total = Number(rows[0]?.total ?? 0);
    return paginatedData(
      rows.map(({ total: _total, ...row }) => row),
      total,
      { currentPage: query.page, entriesPerPage: query.entries_per_page },
    );
  }
}
