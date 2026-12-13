import { Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import type { Readable } from "stream";
import {
  EntityManager,
  FindOptionsWhere,
  In,
  IsNull,
  Repository,
} from "typeorm";
import type { QueryDeepPartialEntity } from "typeorm/query-builder/QueryPartialEntity";

import {
  Analysis,
  AnalysisStatus,
} from "src/base_modules/analyses/analysis.entity";
import { AuthenticatedUser } from "src/base_modules/auth/auth.types";
import { NotificationContentType } from "src/base_modules/notifications/notification.entity";
import { OrganizationLoggerService } from "src/base_modules/organizations/log/organizationLogger.service";
import { ActionType } from "src/base_modules/organizations/log/orgAuditLog.types";
import { MemberRole } from "src/base_modules/organizations/memberships/orgMembership.types";
import {
  IntegrationProvider,
  Project,
} from "src/base_modules/projects/project.entity";
import {
  MembershipsRepository,
  ProjectsRepository,
} from "src/base_modules/shared/repositories";
import type { User } from "src/base_modules/users/users.entity";
import { Result } from "src/codeclarity_modules/results/result.entity";
import { CodeClarityLogger } from "src/services/logger.service";
import { EntityNotFound, NotAuthorized } from "src/types/error.types";
import { trimTrailingSlashes } from "src/utils/outbound-url";

import {
  AiScan,
  AiScanConsentSummary,
  AiScanView,
  type FrozenEndpoint,
} from "./ai-scan.entity";
import {
  AiScanCheckpoint,
  AiScanCheckpointView,
} from "./ai-scan-checkpoint.entity";
import { AiScanEndpoint } from "./ai-scan-endpoint.entity";
import {
  AiScanConsentState,
  AiScanEndpointStatus,
  isHosted,
} from "./ai-scan-endpoint.types";
import { AiScanEndpointConsent } from "./ai-scan-endpoint-consent.entity";
import { consentState, latestConsents } from "./ai-scan-endpoint-consents";
import { AiScanFinding } from "./ai-scan-finding.entity";
import { countsAsFound } from "./ai-scan-finding-view";
import {
  AiScanHypothesis,
  AiScanHypothesisView,
} from "./ai-scan-hypothesis.entity";
import { AiScanRecordFetcher } from "./ai-scan-record-fetcher";
import { AiScanStepPublisher } from "./ai-scan-step-publisher";
import {
  type ActiveAiScan,
  AiScanEndpointConsentRequired,
  AiScanEndpointUnavailable,
  AiScanHostedNotAllowed,
  AiScanHypothesisNotQueued,
  AiScanNotActive,
  AiScanOrgLimitReached,
  AiScanProjectBusy,
  AiScanRecordDeleted,
  AiScansNotEnabled,
  CheckpointAlreadyAnswered,
  InvalidCheckpointDecision,
  NoFinishedAnalysis,
  NotJavaScriptProject,
} from "./ai-scans.errors";
import {
  AI_SCAN_START_LOCK,
  AiScanCheckpointAnswerBody,
  AiScanCheckpointStatus,
  AiScanCreateBody,
  AiScanEarlierRun,
  AiScanHypothesisStatus,
  AiScanStatus,
} from "./ai-scans.types";
import { checkDecision, type CheckpointView } from "./checkpoint-decision";

// Analysis statuses that leave a checkout the scan can copy.
const FINISHED_ANALYSIS = [
  AnalysisStatus.COMPLETED,
  AnalysisStatus.FINISHED,
  AnalysisStatus.SUCCESS,
];

// The service's step that wraps up a stopped scan.
const STOP_STEP = "stop";

// The service's step that applies a checkpoint answer.
const APPLY_STEP = "apply";

// The preview scans JS and TS only; the JavaScript SBOM plugin marks such a project.
const JAVASCRIPT_SBOM_PLUGIN = "js-sbom";

const STOPPED_BY_USER = "Stopped by a user.";

/** The reason a project's hosted scans stop when it no longer allows them. */
export const HOSTED_NOT_ALLOWED = "Not allowed for this project.";

// Serialises scan starts per organization, with the organization's id as the second key.

const ACTIVE_STATUSES = [
  AiScanStatus.QUEUED,
  AiScanStatus.RUNNING,
  AiScanStatus.WAITING_FOR_USER,
];

/** Active scans an organization may have at once: AI_SCAN_MAX_ACTIVE_PER_ORG, default 2. */
function maxActivePerOrg(): number {
  const n = Number(process.env["AI_SCAN_MAX_ACTIVE_PER_ORG"] ?? "");
  return Number.isInteger(n) && n >= 1 ? n : 2;
}

// The consent a hosted scan pinned at start, if any.
function pinnedConsentId(scan: AiScan): string | null {
  return scan.endpoint?.consentId ?? null;
}

// A hosted scan's running cost against its frozen cap; both null on Ollama.
function costOf(scan: AiScan): {
  cost_usd: number | null;
  cost_cap_usd: number | null;
} {
  const cap = scan.endpoint?.maxCostPerScanUsd;
  if (typeof cap !== "number") return { cost_usd: null, cost_cap_usd: null };
  return { cost_usd: scan.cost_usd ?? 0, cost_cap_usd: cap };
}

// Hypothesis statuses once triage chose it: waiting, being investigated, ended.
const CHOSEN_HYPOTHESIS = [
  AiScanHypothesisStatus.PICKED,
  AiScanHypothesisStatus.ITERATING,
  AiScanHypothesisStatus.STOPPED,
];

// A user as the Live tab names them; null when there is none.
function personOf(
  user: User | null | undefined,
): { id: string; name: string } | null {
  return user
    ? { id: user.id, name: `${user.first_name} ${user.last_name}` }
    : null;
}

@Injectable()
export class AiScansService {
  private readonly logger = CodeClarityLogger.forService("AiScans");

  constructor(
    private readonly stepPublisher: AiScanStepPublisher,
    private readonly recordFetcher: AiScanRecordFetcher,
    private readonly membershipsRepository: MembershipsRepository,
    private readonly projectsRepository: ProjectsRepository,
    private readonly auditLog: OrganizationLoggerService,
    @InjectRepository(AiScan, "codeclarity")
    private readonly scans: Repository<AiScan>,
    @InjectRepository(AiScanCheckpoint, "codeclarity")
    private readonly checkpoints: Repository<AiScanCheckpoint>,
    @InjectRepository(Analysis, "codeclarity")
    private readonly analyses: Repository<Analysis>,
    @InjectRepository(Result, "codeclarity")
    private readonly results: Repository<Result>,
    @InjectRepository(AiScanFinding, "codeclarity")
    private readonly findings: Repository<AiScanFinding>,
    @InjectRepository(AiScanEndpoint, "codeclarity")
    private readonly endpoints: Repository<AiScanEndpoint>,
  ) {}

  private get consents(): Repository<AiScanEndpointConsent> {
    return this.endpoints.manager.getRepository(AiScanEndpointConsent);
  }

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
      if (countsAsFound(f)) count.listed += 1;
      if (f.is_new === true) count.fresh += 1;
    }
    return counts;
  }

  private async views(
    scans: AiScan[],
    user: AuthenticatedUser,
  ): Promise<AiScanView[]> {
    const ids = scans.map((s) => s.id);
    const counts = await this.counts(ids);
    const attention = await this.attention(ids);
    const places = await this.queuePositions(ids);
    const consents = await this.pinnedConsents(scans);
    return scans.map((scan) =>
      Object.assign(new AiScanView(), scan, {
        analysis_id: scan.analysis?.id ?? null,
        finding_count: counts.get(scan.id)?.listed ?? 0,
        new_finding_count: counts.get(scan.id)?.fresh ?? 0,
        waiting_since: attention.get(scan.id)?.waiting_since ?? null,
        started_by_me: attention.get(scan.id)?.starter === user.userId,
        ...costOf(scan),
        queue_position: places.get(scan.id) ?? null,
        consent: consents.get(pinnedConsentId(scan) ?? "") ?? null,
      }),
    );
  }

  // Who gave the consent each hosted scan runs under, and when.
  private async pinnedConsents(
    scans: AiScan[],
  ): Promise<Map<string, AiScanConsentSummary>> {
    const ids = scans.flatMap((s) => pinnedConsentId(s) ?? []);
    if (ids.length === 0) return new Map();
    const rows = await this.consents.find({
      where: { id: In(ids) },
      relations: { given_by: true },
    });
    return new Map(
      rows.map((c) => [
        c.id,
        {
          id: c.id,
          given_by: c.given_by
            ? `${c.given_by.first_name} ${c.given_by.last_name}`
            : null,
          given_on: c.given_on,
        },
      ]),
    );
  }

  // Each queued scan's place among all queued scans, oldest first, as the service admits them.
  private async queuePositions(
    scanIds: string[],
  ): Promise<Map<string, number>> {
    if (scanIds.length === 0) return new Map();
    const rows: { id: string; place: number }[] = await this.scans.query(
      `SELECT s.id, (SELECT count(*) FROM ai_scan o WHERE o.status = $2
         AND (o.created_on, o.id) <= (s.created_on, s.id))::int AS place
       FROM ai_scan s WHERE s.id = ANY($1) AND s.status = $2`,
      [scanIds, AiScanStatus.QUEUED],
    );
    return new Map(rows.map((r) => [r.id, r.place]));
  }

  // Who started each scan, and since when a waiting one waits at its checkpoint.
  private async attention(
    scanIds: string[],
  ): Promise<
    Map<string, { starter: string | null; waiting_since: Date | null }>
  > {
    const rows: {
      id: string;
      starter: string | null;
      waiting_since: Date | null;
    }[] = await this.scans.query(
      `SELECT s.id, s."createdById" AS starter, c.created_on AS waiting_since
       FROM ai_scan s
       LEFT JOIN ai_scan_checkpoint c
         ON c."scanId" = s.id AND c.status = $2 AND s.status = $3
       WHERE s.id = ANY($1)`,
      [scanIds, AiScanCheckpointStatus.WAITING, AiScanStatus.WAITING_FOR_USER],
    );
    return new Map(rows.map((r) => [r.id, r]));
  }

  private async authorize(
    orgId: string,
    projectId: string,
    user: AuthenticatedUser,
    role: MemberRole,
  ): Promise<void> {
    // Organization tokens only read; the controller's guard refuses them first.
    if (user.organizationToken && role !== MemberRole.USER) {
      throw new NotAuthorized();
    }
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
    await this.assertEnabled(this.scans.manager, orgId);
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
    const project = await this.projectsRepository.getProjectById(projectId);
    const endpoint = await this.freezeEndpoint(
      orgId,
      body.endpoint_id,
      project.allow_hosted_ai_scans,
    );
    const scan = await this.scans.manager.transaction(async (tx) => {
      await tx.query("SELECT pg_advisory_xact_lock($1, hashtext($2))", [
        AI_SCAN_START_LOCK,
        orgId,
      ]);
      // Checked again under the lock the switch-off takes, so no start slips past it.
      await this.assertEnabled(tx, orgId);
      const active = await this.activeScans(tx, orgId);
      const onProject = active.filter((s) => s.project_id === projectId);
      if (onProject.length > 0) throw new AiScanProjectBusy(onProject);
      if (active.length >= maxActivePerOrg()) {
        throw new AiScanOrgLimitReached(active);
      }
      const scans = tx.getRepository(AiScan);
      return scans.save(
        scans.create({
          organization: { id: orgId },
          project: { id: projectId },
          analysis: { id: analysis.id },
          created_by: { id: user.userId },
          mode: body.mode,
          endpoint_row: { id: endpoint.id },
          endpoint: { ...endpoint },
          status: AiScanStatus.QUEUED,
          created_on: new Date(),
        }),
      );
    });
    await this.audit(
      ActionType.AiScanStarted,
      `The User started a ${body.mode} AI scan of project ${await this.projectName(projectId)}.`,
      orgId,
      user,
    );
    return scan.id;
  }

  // The organization's queued, running and waiting scans, oldest first.
  private async assertEnabled(m: EntityManager, orgId: string): Promise<void> {
    const [row] = await m.query<{ enabled: boolean }[]>(
      `SELECT ai_scans_enabled AS enabled FROM organization WHERE id = $1`,
      [orgId],
    );
    if (!row?.enabled) throw new AiScansNotEnabled();
  }

  private async activeScans(
    tx: EntityManager,
    orgId: string,
  ): Promise<ActiveAiScan[]> {
    const rows: (Omit<ActiveAiScan, "created_on"> & { created_on: Date })[] =
      await tx.query(
        `SELECT s.id, s.status, s."projectId" AS project_id, p.name AS project_name, s.created_on
         FROM ai_scan s JOIN project p ON p.id = s."projectId"
         WHERE s."organizationId" = $1 AND s.status = ANY($2)
         ORDER BY s.created_on, s.id`,
        [orgId, ACTIVE_STATUSES],
      );
    return rows.map((r) => ({
      ...r,
      created_on: new Date(r.created_on).toISOString(),
    }));
  }

  /** The latest finished scan of the commit a new scan would read: the latest finished analysis's. */
  async earlierRun(
    orgId: string,
    projectId: string,
    user: AuthenticatedUser,
  ): Promise<AiScanEarlierRun | null> {
    await this.authorize(orgId, projectId, user, MemberRole.USER);
    const latest = await this.analyses.findOne({
      where: { project: { id: projectId }, status: In(FINISHED_ANALYSIS) },
      order: { created_on: "DESC" },
    });
    if (!latest?.commit_hash) return null;
    const rows: { id: string; ended_on: Date; name: string | null }[] =
      await this.scans.query(
        `SELECT s.id, s.ended_on, s.endpoint->>'name' AS name
         FROM ai_scan s LEFT JOIN analysis a ON a.id = s."analysisId"
         WHERE s."organizationId" = $1 AND s."projectId" = $2 AND s.status = $3
           AND (s.source_commit = $4 OR a.commit_hash = $4)
         ORDER BY s.ended_on DESC NULLS LAST LIMIT 1`,
        [orgId, projectId, AiScanStatus.FINISHED, latest.commit_hash],
      );
    const row = rows[0];
    if (!row) return null;
    return Object.assign(new AiScanEarlierRun(), {
      scan_id: row.id,
      ended_on: row.ended_on,
      endpoint_name: row.name,
    });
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
    return this.views(scans, user);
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

  /** Stops a scan by a user, as stopScan does, and audits it. */
  async stop(
    orgId: string,
    projectId: string,
    scanId: string,
    user: AuthenticatedUser,
  ): Promise<void> {
    await this.authorize(orgId, projectId, user, MemberRole.MODERATOR);
    await this.find(orgId, projectId, scanId);
    const outcome = await this.stopScan(scanId, {
      stop_requested: true,
      stop_reason: STOPPED_BY_USER,
      stopped_by: { id: user.userId },
    });
    if (outcome === null) throw new AiScanNotActive();
    if (outcome === "already") return;
    await this.stopped(orgId, projectId, user, outcome === "cancelled");
  }

  /**
   * Stops the active scans of an endpoint with a reason: queued ones end at once and are
   * audited here, the others end through the service, which audits them.
   */
  async stopEndpointScans(
    orgId: string,
    endpointId: string,
    reason: string,
    user: AuthenticatedUser,
  ): Promise<void> {
    await this.stopActive(
      { organization: { id: orgId }, endpoint_row: { id: endpointId } },
      reason,
      user,
    );
  }

  /** Stops the project's active scans on hosted endpoints, in every organization, with a reason. */
  async stopProjectHostedScans(
    projectId: string,
    reason: string,
    user: AuthenticatedUser,
  ): Promise<void> {
    await this.stopActive(
      { project: { id: projectId } },
      reason,
      user,
      (scan) => isHosted(scan.endpoint),
    );
  }

  // Stops the matching active scans; queued ones end at once and are audited here.
  private async stopActive(
    where: FindOptionsWhere<AiScan>,
    reason: string,
    user: AuthenticatedUser,
    only: (scan: AiScan) => boolean = () => true,
  ): Promise<void> {
    const active = await this.scans.find({
      where: { ...where, status: In(ACTIVE_STATUSES) },
      relations: { project: true, organization: true },
    });
    for (const scan of active.filter(only)) {
      const outcome = await this.stopScan(
        scan.id,
        {
          stop_requested: true,
          stop_reason: reason,
        },
        { stopped_by: { id: user.userId } },
      );
      if (outcome === "cancelled") {
        await this.audit(
          ActionType.AiScanStopped,
          `A queued AI scan of project ${scan.project.name} was cancelled: ${reason}`,
          scan.organization.id,
          user,
        );
      }
    }
  }

  /**
   * Stops one scan: a queued one ends at once, a running one is asked to stop after its current
   * model turn, and a waiting one gets the stop step (merge and citation check). Null when ended.
   */
  private async stopScan(
    scanId: string,
    by: QueryDeepPartialEntity<AiScan>,
    cancelledBy: QueryDeepPartialEntity<AiScan> = {},
  ): Promise<"cancelled" | "stopping" | "already" | null> {
    // Each update is guarded by the state it read, so a scan that moves on meanwhile is read again.
    for (let tries = 0; tries < 3; tries++) {
      const scan = await this.scans.findOne({
        where: { id: scanId },
        relations: { project: true, organization: true },
      });
      if (!scan) return null;
      switch (scan.status) {
        case AiScanStatus.QUEUED: {
          // An answered scan waiting for a slot has findings to wrap up, so it gets the stop step.
          if (scan.started_on !== null) {
            if (await this.giveStopStep(scan, by)) return "stopping";
            break;
          }
          const res = await this.scans.update(
            { id: scan.id, status: AiScanStatus.QUEUED },
            {
              ...by,
              ...cancelledBy,
              status: AiScanStatus.STOPPED,
              ended_on: new Date(),
            },
          );
          if (res.affected) return "cancelled";
          break;
        }
        case AiScanStatus.RUNNING: {
          if (scan.stop_requested) return "already";
          const res = await this.scans.update(
            {
              id: scan.id,
              status: AiScanStatus.RUNNING,
              stop_requested: false,
            },
            by,
          );
          if (res.affected) return "stopping";
          break;
        }
        case AiScanStatus.WAITING_FOR_USER: {
          if (await this.giveStopStep(scan, by)) return "stopping";
          break;
        }
        default:
          return null;
      }
    }
    return null;
  }

  // Moves a scan not running a step to the stop step, guarded by the state it was read in.
  private async giveStopStep(
    scan: AiScan,
    by: QueryDeepPartialEntity<AiScan>,
  ): Promise<boolean> {
    const seq = scan.step_seq + 1;
    const res = await this.scans.update(
      { id: scan.id, status: scan.status, step_seq: scan.step_seq },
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
    if (!res.affected) return false;
    await this.publishStep(scan, seq, "stop");
    return true;
  }

  // Publishes a step; when that fails, the service's reaper republishes it once the heartbeat is stale.
  private async publishStep(
    scan: AiScan,
    seq: number,
    step: string,
  ): Promise<void> {
    try {
      await this.stepPublisher.publish({ scanId: scan.id, seq });
    } catch (error) {
      this.logger.warn(`Could not publish the AI scan ${step} step`, {
        aiScanId: scan.id,
        projectId: scan.project.id,
        organizationId: scan.organization.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /** The scan's checkpoints, oldest first. */
  async listCheckpoints(
    orgId: string,
    projectId: string,
    scanId: string,
    user: AuthenticatedUser,
  ): Promise<AiScanCheckpointView[]> {
    await this.authorize(orgId, projectId, user, MemberRole.USER);
    await this.find(orgId, projectId, scanId);
    const rows = await this.checkpoints.find({
      where: { scan: { id: scanId } },
      relations: { answered_by: true },
      order: { seq: "ASC" },
    });
    return rows.map((cp) =>
      Object.assign(new AiScanCheckpointView(), cp, {
        answered_by: personOf(cp.answered_by),
      }),
    );
  }

  /** The scan's hypotheses in the order triage gave them; they arrive slice by slice. */
  async listHypotheses(
    orgId: string,
    projectId: string,
    scanId: string,
    user: AuthenticatedUser,
  ): Promise<AiScanHypothesisView[]> {
    await this.authorize(orgId, projectId, user, MemberRole.USER);
    await this.find(orgId, projectId, scanId);
    const rows = await this.scans.manager.getRepository(AiScanHypothesis).find({
      where: { scan: { id: scanId } },
      relations: { slice: true, skipped_by: true },
    });
    // Keys are H1, H2, ..., H10, so they sort by number.
    const order = (h: AiScanHypothesis): number => Number(h.key.slice(1));
    return rows
      .sort((a, b) => order(a) - order(b))
      .map((h) => ({
        key: h.key,
        summary: h.summary,
        focus: h.focus,
        severity: h.severity,
        // The service writes "" when there is no likelihood.
        confidence: h.detail?.["confidence"]
          ? (h.detail["confidence"] as string)
          : null,
        status: h.status,
        // Long text, so only the few chosen ones carry it.
        reason:
          CHOSEN_HYPOTHESIS.includes(h.status) && h.detail?.["reason"]
            ? (h.detail["reason"] as string)
            : null,
        // 0 when it is not waiting for its turn.
        queue: Number(h.detail?.["queue"] ?? 0) || null,
        passes: Number(h.detail?.["passes"] ?? 0),
        stop: h.detail?.["stop"] ? (h.detail["stop"] as string) : null,
        skipped_on: h.skipped_on,
        skipped_by: personOf(h.skipped_by),
        slice: { key: h.slice.key, title: h.slice.title },
      }));
  }

  /**
   * Asks the service to skip a hypothesis, or takes that back before it took effect.
   * @throws {AiScanNotActive} When the scan has ended
   * @throws {AiScanHypothesisNotQueued} When the hypothesis is neither queued nor being investigated
   */
  async skipHypothesis(
    orgId: string,
    projectId: string,
    scanId: string,
    key: string,
    skipped: boolean,
    user: AuthenticatedUser,
  ): Promise<void> {
    await this.authorize(orgId, projectId, user, MemberRole.MODERATOR);
    const scan = await this.find(orgId, projectId, scanId);
    const hypotheses = this.scans.manager.getRepository(AiScanHypothesis);
    const where = { scan: { id: scanId }, key };
    const row = await hypotheses.findOne({ where });
    if (!row) throw new EntityNotFound();
    if (!ACTIVE_STATUSES.includes(scan.status)) throw new AiScanNotActive();
    if ((row.skipped_on !== null) === skipped) return;
    const changed = await hypotheses.update(
      {
        ...where,
        status: In([
          AiScanHypothesisStatus.PICKED,
          AiScanHypothesisStatus.ITERATING,
        ]),
      },
      skipped
        ? { skipped_on: new Date(), skipped_by: { id: user.userId } }
        : { skipped_on: null, skipped_by: null },
    );
    if (!changed.affected) throw new AiScanHypothesisNotQueued();
  }

  /**
   * Stores a checkpoint answer and queues the scan again with the step that applies it; the
   * service resumes it when its endpoint has room.
   * @throws {InvalidCheckpointDecision} When the decision does not fit the checkpoint's view
   * @throws {CheckpointAlreadyAnswered} When someone answered first
   * @throws {AiScanNotActive} When the scan is no longer waiting
   */
  async answerCheckpoint(
    orgId: string,
    projectId: string,
    scanId: string,
    checkpointId: string,
    body: AiScanCheckpointAnswerBody,
    user: AuthenticatedUser,
  ): Promise<void> {
    await this.authorize(orgId, projectId, user, MemberRole.MODERATOR);
    await this.find(orgId, projectId, scanId);
    const cp = await this.checkpoints.findOne({
      where: { id: checkpointId, scan: { id: scanId } },
      relations: { answered_by: true },
    });
    if (!cp) throw new EntityNotFound();
    // A checkpoint closed unanswered belongs to a scan that has ended.
    if (cp.status === AiScanCheckpointStatus.UNANSWERED) {
      throw new AiScanNotActive();
    }
    if (cp.status !== AiScanCheckpointStatus.WAITING) throw answeredBy(cp);
    const errors = checkDecision(
      cp.view as unknown as CheckpointView,
      body.decision,
    );
    if (errors.length > 0) throw new InvalidCheckpointDecision(errors);

    // Both updates are guarded, so a second answer or a stop meanwhile changes nothing.
    const stored = await this.checkpoints.manager.transaction(async (tx) => {
      const answered = await tx.update(
        AiScanCheckpoint,
        { id: cp.id, status: AiScanCheckpointStatus.WAITING },
        {
          status: AiScanCheckpointStatus.ANSWERED,
          // The jsonb column takes the decision object as it came.
          decision: body.decision as QueryDeepPartialEntity<
            Record<string, unknown>
          >,
          answered_by: { id: user.userId },
          answered_on: new Date(),
          decision_ms: body.decision_ms,
          why_count: body.why_count,
        },
      );
      if (!answered.affected) return null;
      const scan = await tx.findOneByOrFail(AiScan, { id: scanId });
      const moved = await tx.update(
        AiScan,
        {
          id: scanId,
          status: AiScanStatus.WAITING_FOR_USER,
          step_seq: scan.step_seq,
        },
        {
          status: AiScanStatus.QUEUED,
          step_seq: scan.step_seq + 1,
          next_step: { kind: APPLY_STEP, checkpointId: cp.id },
          stage: APPLY_STEP,
          heartbeat_at: new Date(),
          step_attempt: 0,
          requeued_at: null,
        },
      );
      // Rolls the answer back too.
      if (!moved.affected) throw new AiScanNotActive();
      // The starter no longer needs telling.
      await tx.query(
        `DELETE FROM notification WHERE content_type = $1 AND content->>'checkpoint_id' = $2`,
        [NotificationContentType.AiScanCheckpoint, cp.id],
      );
      return true;
    });
    if (stored === null) {
      const now = await this.checkpoints.findOneOrFail({
        where: { id: cp.id },
        relations: { answered_by: true },
      });
      throw answeredBy(now);
    }
  }

  /**
   * The endpoint a new scan runs on, with the settings it keeps; refuses a removed or failing one.
   * @throws {AiScanEndpointUnavailable}
   */
  private async freezeEndpoint(
    orgId: string,
    id: string,
    hostedAllowed: boolean,
  ): Promise<FrozenEndpoint> {
    const e = await this.endpoints.findOneBy({
      id,
      organization: { id: orgId },
    });
    if (!e || e.removed || e.status === AiScanEndpointStatus.FAILING) {
      throw new AiScanEndpointUnavailable();
    }
    const frozen: FrozenEndpoint = {
      id: e.id,
      name: e.name,
      kind: e.kind,
      model: e.model,
      baseUrl: e.base_url,
      contextLength: e.context_length,
      maxConcurrentScans: e.max_concurrent_scans,
    };
    if (!isHosted(e)) return frozen;
    if (!hostedAllowed) throw new AiScanHostedNotAllowed();
    const consentId = await this.hostedConsent(e);
    if (consentId === null || !e.price_table || !e.max_cost_per_scan_usd) {
      throw new AiScanEndpointConsentRequired();
    }
    return {
      ...frozen,
      priceTable: e.price_table,
      maxCostPerScanUsd: e.max_cost_per_scan_usd,
      consentId,
    };
  }

  /** The id of the consent a hosted scan may run under: the latest, if given and current. */
  private async hostedConsent(e: AiScanEndpoint): Promise<string | null> {
    const latest = (await latestConsents(this.consents, [e.id])).get(e.id);
    return consentState(e, latest) === AiScanConsentState.GIVEN
      ? latest!.id
      : null;
  }

  private async audit(
    action: ActionType,
    description: string,
    orgId: string,
    user: AuthenticatedUser,
  ): Promise<void> {
    await this.auditLog.addAuditLog(action, description, orgId, user.userId);
  }

  private async projectName(projectId: string): Promise<string> {
    return (await this.projectsRepository.getProjectById(projectId)).name;
  }

  private async stopped(
    orgId: string,
    projectId: string,
    user: AuthenticatedUser,
    queued: boolean,
  ): Promise<void> {
    const project = await this.projectName(projectId);
    await this.audit(
      ActionType.AiScanStopped,
      queued
        ? `The User cancelled a queued AI scan of project ${project}.`
        : `The User stopped an AI scan of project ${project}.`,
      orgId,
      user,
    );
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

  /** Opens the scan's record and source archive for an ADMIN, and audits the download. */
  async openRecord(
    orgId: string,
    projectId: string,
    scanId: string,
    user: AuthenticatedUser,
  ): Promise<Readable> {
    await this.authorize(orgId, projectId, user, MemberRole.ADMIN);
    const scan = await this.find(orgId, projectId, scanId);
    if (scan.record_deleted_at !== null) throw new AiScanRecordDeleted();
    const archive = await this.recordFetcher.open(orgId, scanId);
    const project = await this.projectName(projectId);
    await this.audit(
      ActionType.AiScanRecordDownloaded,
      `The User downloaded the record of an AI scan of project ${project}.`,
      orgId,
      user,
    );
    return archive;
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
    // A branch analysis stores an empty commit.
    const latestCommit = latest?.commit_hash?.trim();
    const [view] = await this.views([withRelations], user);
    return Object.assign(view!, {
      latest_analysis_commit:
        latestCommit === "" ? null : (latestCommit ?? null),
      link_base: linkBase(withRelations.project, scan.source_commit),
    });
  }
}

// The web prefix of a file at the commit on GitHub or GitLab, or null.
function linkBase(project: Project, commit: string | null): string | null {
  if (!commit || !(project.url ?? "").startsWith("https://")) return null;
  const repo = trimTrailingSlashes(project.url).replace(/\.git$/, "");
  if (project.integration_provider === IntegrationProvider.GITHUB) {
    return `${repo}/blob/${commit}/`;
  }
  if (project.integration_provider === IntegrationProvider.GITLAB) {
    return `${repo}/-/blob/${commit}/`;
  }
  return null;
}

function answeredBy(cp: AiScanCheckpoint): CheckpointAlreadyAnswered {
  const by = cp.answered_by
    ? {
        id: cp.answered_by.id,
        name: `${cp.answered_by.first_name} ${cp.answered_by.last_name}`,
      }
    : null;
  return new CheckpointAlreadyAnswered(by, cp.answered_on);
}
