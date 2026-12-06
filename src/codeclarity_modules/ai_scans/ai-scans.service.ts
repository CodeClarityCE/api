import { Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { In, IsNull, Repository } from "typeorm";

import {
  Analysis,
  AnalysisStatus,
} from "src/base_modules/analyses/analysis.entity";
import { AuthenticatedUser } from "src/base_modules/auth/auth.types";
import { MemberRole } from "src/base_modules/organizations/memberships/orgMembership.types";
import {
  IntegrationProvider,
  Project,
} from "src/base_modules/projects/project.entity";
import {
  MembershipsRepository,
  ProjectsRepository,
} from "src/base_modules/shared/repositories";
import { Result } from "src/codeclarity_modules/results/result.entity";
import { CodeClarityLogger } from "src/services/logger.service";
import { EntityNotFound } from "src/types/error.types";

import { AiScan, AiScanView } from "./ai-scan.entity";
import { AiScanFinding } from "./ai-scan-finding.entity";
import { hiddenBehind } from "./ai-scan-finding-view";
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
    @InjectRepository(AiScanFinding, "codeclarity")
    private readonly findings: Repository<AiScanFinding>,
  ) {}

  // Listed and new findings per scan.
  private async counts(
    scanIds: string[],
  ): Promise<Map<string, { listed: number; fresh: number }>> {
    const counts = new Map(scanIds.map((id) => [id, { listed: 0, fresh: 0 }]));
    if (scanIds.length === 0) return counts;
    const findings = await this.findings.find({
      select: {
        id: true,
        verdict: true,
        review_state: true,
        is_new: true,
        scan: { id: true },
      },
      where: { scan: { id: In(scanIds) }, merged_into: IsNull() },
      relations: { scan: true },
    });
    for (const f of findings) {
      const count = counts.get(f.scan.id)!;
      if (hiddenBehind(f).length === 0) count.listed += 1;
      if (f.is_new === true) count.fresh += 1;
    }
    return counts;
  }

  private async views(scans: AiScan[]): Promise<AiScanView[]> {
    const counts = await this.counts(scans.map((s) => s.id));
    return scans.map((scan) =>
      Object.assign(new AiScanView(), scan, {
        analysis_id: scan.analysis?.id ?? null,
        finding_count: counts.get(scan.id)?.listed ?? 0,
        new_finding_count: counts.get(scan.id)?.fresh ?? 0,
      }),
    );
  }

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
  ): Promise<AiScanView[]> {
    await this.authorize(orgId, projectId, user, MemberRole.USER);
    const scans = await this.scans.find({
      where: { project: { id: projectId }, organization: { id: orgId } },
      relations: { analysis: true },
      order: { created_on: "DESC" },
      take: 100,
    });
    return this.views(scans);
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

  /** One scan with its counts, the latest analysis commit and links to its files. */
  async view(
    orgId: string,
    projectId: string,
    scanId: string,
    user: AuthenticatedUser,
  ): Promise<AiScanView> {
    const scan = await this.get(orgId, projectId, scanId, user);
    const withRelations = await this.scans.findOneOrFail({
      where: { id: scan.id },
      relations: { analysis: true, project: true },
    });
    const latest = await this.analyses.findOne({
      where: { project: { id: projectId }, status: In(FINISHED_ANALYSIS) },
      order: { created_on: "DESC" },
    });
    const [view] = await this.views([withRelations]);
    return Object.assign(view!, {
      latest_analysis_commit: latest?.commit_hash ?? null,
      link_base: linkBase(withRelations.project, scan.source_commit),
    });
  }
}

// The web prefix of a file at the commit on GitHub or GitLab, or null.
function linkBase(project: Project, commit: string | null): string | null {
  if (!commit || !(project.url ?? "").startsWith("https://")) return null;
  const repo = project.url.replace(/\/+$/, "").replace(/\.git$/, "");
  if (project.integration_provider === IntegrationProvider.GITHUB) {
    return `${repo}/blob/${commit}/`;
  }
  if (project.integration_provider === IntegrationProvider.GITLAB) {
    return `${repo}/-/blob/${commit}/`;
  }
  return null;
}
