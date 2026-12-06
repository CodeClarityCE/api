import { Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { In, Repository } from "typeorm";

import {
  Analysis,
  AnalysisStatus,
} from "src/base_modules/analyses/analysis.entity";
import { AuthenticatedUser } from "src/base_modules/auth/auth.types";
import { MemberRole } from "src/base_modules/organizations/memberships/orgMembership.types";
import {
  MembershipsRepository,
  ProjectsRepository,
} from "src/base_modules/shared/repositories";
import { Result } from "src/codeclarity_modules/results/result.entity";
import { EntityNotFound } from "src/types/error.types";

import { AiScan } from "./ai-scan.entity";
import {
  AiScansNotEnabled,
  NoFinishedAnalysis,
  NotJavaScriptProject,
} from "./ai-scans.errors";
import { AiScanCreateBody, AiScanStatus } from "./ai-scans.types";

// Analysis statuses that leave a checkout the scan can copy.
const FINISHED_ANALYSIS = [
  AnalysisStatus.COMPLETED,
  AnalysisStatus.FINISHED,
  AnalysisStatus.SUCCESS,
];

// The preview scans JS and TS only; the JavaScript SBOM plugin marks such a project.
const JAVASCRIPT_SBOM_PLUGIN = "js-sbom";

// The preview stays hidden unless the instance turns it on.
function aiScansEnabled(): boolean {
  return process.env["AI_SCANS_PREVIEW"] === "true";
}

@Injectable()
export class AiScansService {
  constructor(
    private readonly membershipsRepository: MembershipsRepository,
    private readonly projectsRepository: ProjectsRepository,
    @InjectRepository(AiScan, "codeclarity")
    private readonly scans: Repository<AiScan>,
    @InjectRepository(Analysis, "codeclarity")
    private readonly analyses: Repository<Analysis>,
    @InjectRepository(Result, "codeclarity")
    private readonly results: Repository<Result>,
  ) {}

  private async authorize(
    orgId: string,
    projectId: string,
    user: AuthenticatedUser,
    role: MemberRole,
  ): Promise<void> {
    if (!aiScansEnabled()) throw new AiScansNotEnabled();
    await this.membershipsRepository.hasRequiredRole(orgId, user.userId, role);
    await this.projectsRepository.doesProjectBelongToOrg(projectId, orgId);
  }

  /** Queues a scan of the project at a finished analysis's commit; the service admits it. */
  async create(
    orgId: string,
    projectId: string,
    body: AiScanCreateBody,
    user: AuthenticatedUser,
  ): Promise<string> {
    await this.authorize(orgId, projectId, user, MemberRole.MODERATOR);
    const analysis = await this.analyses.findOne({
      where: {
        ...(body.analysis_id ? { id: body.analysis_id } : {}),
        project: { id: projectId },
        status: In(FINISHED_ANALYSIS),
      },
      order: { created_on: "DESC" },
    });
    if (!analysis) throw new NoFinishedAnalysis();
    const isJavaScript = await this.results.exists({
      where: { analysis: { id: analysis.id }, plugin: JAVASCRIPT_SBOM_PLUGIN },
    });
    if (!isJavaScript) throw new NotJavaScriptProject();
    const scan = await this.scans.save(
      this.scans.create({
        organization: { id: orgId },
        project: { id: projectId },
        analysis: { id: analysis.id },
        created_by: { id: user.userId },
        mode: body.mode,
        status: AiScanStatus.QUEUED,
        created_on: new Date(),
      }),
    );
    return scan.id;
  }

  /** The project's scans, newest first. */
  async list(
    orgId: string,
    projectId: string,
    user: AuthenticatedUser,
  ): Promise<AiScan[]> {
    await this.authorize(orgId, projectId, user, MemberRole.USER);
    return this.scans.find({
      where: { project: { id: projectId }, organization: { id: orgId } },
      order: { created_on: "DESC" },
      take: 100,
    });
  }

  async get(
    orgId: string,
    projectId: string,
    scanId: string,
    user: AuthenticatedUser,
  ): Promise<AiScan> {
    await this.authorize(orgId, projectId, user, MemberRole.USER);
    const scan = await this.scans.findOne({
      where: {
        id: scanId,
        project: { id: projectId },
        organization: { id: orgId },
      },
    });
    if (!scan) throw new EntityNotFound();
    return scan;
  }
}
