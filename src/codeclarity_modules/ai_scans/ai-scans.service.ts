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
import { CodeClarityLogger } from "src/services/logger.service";
import { EntityNotFound } from "src/types/error.types";

import { AiScan } from "./ai-scan.entity";
import { AiScanStepPublisher } from "./ai-scan-step-publisher";
import {
  AiScanNotActive,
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

// The service's step that wraps up a stopped scan.
const STOP_STEP = "stop";

// The preview scans JS and TS only; the JavaScript SBOM plugin marks such a project.
const JAVASCRIPT_SBOM_PLUGIN = "js-sbom";

const STOPPED_BY_USER = "Stopped by a user.";

// The preview stays hidden unless the instance turns it on.
function aiScansEnabled(): boolean {
  return process.env["AI_SCANS_PREVIEW"] === "true";
}

@Injectable()
export class AiScansService {
  private readonly logger = CodeClarityLogger.forService("AiScans");

  constructor(
    private readonly stepPublisher: AiScanStepPublisher,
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
    return this.find(orgId, projectId, scanId);
  }

  /**
   * Stops a scan: a queued one ends at once, a running one is asked to stop after its
   * current model turn, and a waiting one gets the stop step (merge and citation check).
   */
  async stop(
    orgId: string,
    projectId: string,
    scanId: string,
    user: AuthenticatedUser,
  ): Promise<void> {
    await this.authorize(orgId, projectId, user, MemberRole.MODERATOR);
    const by = {
      stop_requested: true,
      stop_reason: STOPPED_BY_USER,
      stopped_by: { id: user.userId },
    };
    // Each update is guarded by the state it read, so a scan that moves on meanwhile is read again.
    for (let tries = 0; tries < 3; tries++) {
      const scan = await this.find(orgId, projectId, scanId);
      switch (scan.status) {
        case AiScanStatus.QUEUED: {
          const res = await this.scans.update(
            { id: scan.id, status: AiScanStatus.QUEUED },
            { ...by, status: AiScanStatus.STOPPED, ended_on: new Date() },
          );
          if (res.affected) return;
          break;
        }
        case AiScanStatus.RUNNING: {
          if (scan.stop_requested) return;
          const res = await this.scans.update(
            {
              id: scan.id,
              status: AiScanStatus.RUNNING,
              stop_requested: false,
            },
            by,
          );
          if (res.affected) return;
          break;
        }
        case AiScanStatus.WAITING_FOR_USER: {
          const seq = scan.step_seq + 1;
          const res = await this.scans.update(
            {
              id: scan.id,
              status: AiScanStatus.WAITING_FOR_USER,
              step_seq: scan.step_seq,
            },
            {
              ...by,
              status: AiScanStatus.RUNNING,
              step_seq: seq,
              next_step: { kind: STOP_STEP },
              stage: STOP_STEP,
              heartbeat_at: new Date(),
              step_attempt: 0,
              requeued_at: null,
            },
          );
          if (!res.affected) break;
          try {
            await this.stepPublisher.publish({ scanId: scan.id, seq });
          } catch (error) {
            // The service's reaper republishes the step once its heartbeat is stale.
            this.logger.warn("Could not publish the AI scan stop step", {
              aiScanId: scan.id,
              projectId,
              error: error instanceof Error ? error.message : String(error),
            });
          }
          return;
        }
        default:
          throw new AiScanNotActive();
      }
    }
    throw new AiScanNotActive();
  }

  private async find(
    orgId: string,
    projectId: string,
    scanId: string,
  ): Promise<AiScan> {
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
