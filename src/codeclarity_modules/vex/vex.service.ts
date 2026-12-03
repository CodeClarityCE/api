import { Injectable } from "@nestjs/common";
import { InjectDataSource } from "@nestjs/typeorm";
import { DataSource } from "typeorm";

import { AuthenticatedUser } from "src/base_modules/auth/auth.types";
import { IntegrationProvider } from "src/base_modules/integrations/integrations.entity";
import { MemberRole } from "src/base_modules/organizations/memberships/orgMembership.types";
import { MembershipsRepository } from "src/base_modules/shared/repositories";
import { exceptionMatchesSql } from "src/codeclarity_modules/exceptions/exception-match";
import { RemediationsService } from "src/codeclarity_modules/remediations/remediations.service";
import { SBOMService } from "src/codeclarity_modules/results/sbom/sbom.service";
import { currentAnalysesSql } from "src/codeclarity_modules/vulnerability_instances/current-analysis";
import { ListHiddenReason } from "src/codeclarity_modules/vulnerability_instances/organization-vulnerabilities.types";
import { shownSql } from "src/codeclarity_modules/vulnerability_instances/organization-vulnerability-filters";
import { EntityNotFound } from "src/types/error.types";

import type { CycloneDxDependency } from "./cyclonedx";
import { VexAnalysisNotAvailable } from "./vex.errors";
import type { VexSubject } from "./vex.types";
import { type VexInstanceRow, vexStatements } from "./vex-statements";

interface ProjectRow {
  name: string;
  url: string;
  integration_provider: IntegrationProvider;
  author: string;
}

interface AnalysisRow {
  id: string;
  created_on: Date;
  commit_hash: string | null;
  tag: string | null;
  branch: string;
  stored: boolean;
}

/** Builds what a project's VEX documents state, in any format (see "VEX documents" in spec #452). */
@Injectable()
export class VexService {
  constructor(
    @InjectDataSource("codeclarity") private readonly dataSource: DataSource,
    private readonly membershipsRepository: MembershipsRepository,
    private readonly remediations: RemediationsService,
    private readonly sbom: SBOMService,
  ) {}

  /** The SBOM dependencies of every workspace of a subject's analysis, as the CLI reads them. */
  async dependencies(subject: VexSubject): Promise<CycloneDxDependency[]> {
    return this.sbom.analysisDependencies(subject.analysis_id);
  }

  /**
   * The statements of the project's analysis `analysisId`, or of its current
   * analysis, with exceptions as they stand at `at`.
   */
  async subject(
    orgId: string,
    projectId: string,
    analysisId: string | undefined,
    user: AuthenticatedUser,
    at: Date,
  ): Promise<VexSubject> {
    await this.membershipsRepository.hasRequiredRoleFor(
      orgId,
      user,
      MemberRole.USER,
    );
    const [project] = await this.dataSource.query<ProjectRow[]>(
      `SELECT p.name, p.url, p.integration_provider, o.name AS author
       FROM project p
       JOIN organization_projects_project op ON op."projectId" = p.id
       JOIN organization o ON o.id = op."organizationId"
       WHERE p.id = $1 AND o.id = $2`,
      [projectId, orgId],
    );
    if (!project) throw new EntityNotFound();

    const analysis = await this.analysisOf(orgId, projectId, analysisId);
    const rows = await this.dataSource.query<VexInstanceRow[]>(
      `SELECT i.id, i.vulnerability_id, i.analysis_vulnerability_id, i.aliases,
              i.package, i.ecosystem, i.package_manager, i.installed_version,
              x.kind AS exception_kind, x.justification AS exception_justification,
              x.statement AS exception_statement, x.expires_on AS exception_expires_on,
              x.updated_on AS exception_updated_on
       FROM vulnerability_instance i
       LEFT JOIN LATERAL (
         SELECT e.kind, e.justification, e.statement, e.expires_on, e.updated_on
         FROM vulnerability_exception e
         WHERE ${exceptionMatchesSql("$3::timestamptz")}
         ORDER BY e.created_on DESC, e.id
         LIMIT 1) x ON TRUE
       WHERE i."organizationId" = $1 AND i."analysisId" = $2
         AND (x.kind IS NOT NULL
              OR (${shownSql({ show: [ListHiddenReason.Excepted] }, "$3::timestamptz")}))`,
      [orgId, analysis.id, at],
    );
    const remediations = await this.remediations.forAnalysis(
      orgId,
      analysis.id,
    );

    return {
      author: project.author,
      product: productOf(projectId, project, analysis),
      project_name: project.name,
      analysis_id: analysis.id,
      statements: vexStatements(rows, remediations, analysis.created_on),
    };
  }

  // The named analysis of the project, or its current one; refused when it has no stored results.
  private async analysisOf(
    orgId: string,
    projectId: string,
    analysisId: string | undefined,
  ): Promise<AnalysisRow> {
    const columns = `a.id, a.created_on, a.commit_hash, a.tag, a.branch,
      (a.vulnerability_instances_stored_on IS NOT NULL AND a.vulnerability_instances_have_results) AS stored`;
    if (analysisId) {
      const [named] = await this.dataSource.query<AnalysisRow[]>(
        `SELECT ${columns} FROM analysis a
         WHERE a.id = $1 AND a."projectId" = $2 AND a."organizationId" = $3`,
        [analysisId, projectId, orgId],
      );
      if (!named) throw new EntityNotFound();
      if (!named.stored) throw new VexAnalysisNotAvailable();
      return named;
    }
    const [current] = await this.dataSource.query<AnalysisRow[]>(
      `SELECT ${columns} FROM analysis a
       JOIN (${currentAnalysesSql("$1")}) c ON c.id = a.id
       WHERE c."projectId" = $2`,
      [orgId, projectId],
    );
    if (!current) throw new VexAnalysisNotAvailable();
    return current;
  }
}

// The repository at the analysed commit (or ref) in SPDX's git+ form, or a urn for uploads.
function productOf(
  projectId: string,
  project: ProjectRow,
  analysis: AnalysisRow,
): string {
  if (
    project.integration_provider === IntegrationProvider.FILE ||
    project.url === ""
  ) {
    return `urn:codeclarity:project:${projectId}`;
  }
  const ref = analysis.commit_hash ?? analysis.tag ?? analysis.branch;
  return ref ? `git+${project.url}@${ref}` : `git+${project.url}`;
}
