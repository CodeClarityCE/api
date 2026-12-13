import {
  Injectable,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from "@nestjs/common";
import { InjectDataSource } from "@nestjs/typeorm";
import { DataSource, type EntityManager, In, IsNull, LessThan } from "typeorm";

import {
  Notification,
  NotificationContentType,
  NotificationType,
} from "src/base_modules/notifications/notification.entity";
import { CodeClarityLogger } from "src/services/logger.service";

import { AiScan } from "./ai-scan.entity";
import { isSameFinding, type MatchableFinding } from "./ai-scan-carry-over";
import { AiScanFinding } from "./ai-scan-finding.entity";
import { AiScanFindingReview } from "./ai-scan-finding-review.entity";
import { countsAsFound, parseDetail } from "./ai-scan-finding-view";
import {
  AiScanFindingReviewSource,
  AiScanFindingReviewState,
  AiScanStatus,
} from "./ai-scans.types";

const ENDED = [
  AiScanStatus.FINISHED,
  AiScanStatus.STOPPED,
  AiScanStatus.FAILED,
];

const matchable = (f: AiScanFinding): MatchableFinding => ({
  file: f.file,
  line: f.line,
  focus: f.hypothesis?.focus ?? null,
  citations: parseDetail(f.detail).citations,
});

// Often enough that the starter hears of a finished scan within a minute.
const SWEEP_INTERVAL_MS = 60 * 1000;

// Lets one API replica sweep at a time.
const AI_SCAN_SWEEP_LOCK = 513_001;

/**
 * Matches an ended scan's findings with earlier scans (carry-over and New), tells
 * its starter, and lapses accepted risks on AI scan findings.
 */
@Injectable()
export class AiScanSweep
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = CodeClarityLogger.forService("AiScanSweep");
  private timer: NodeJS.Timeout | undefined;

  constructor(
    @InjectDataSource("codeclarity") private readonly dataSource: DataSource,
  ) {}

  onApplicationBootstrap(): void {
    // Test apps call sweep() themselves.
    if (process.env["ENV"] === "test") return;
    this.timer = setInterval(() => void this.sweep(), SWEEP_INTERVAL_MS);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Runs one sweep; does nothing while another replica sweeps. */
  async sweep(): Promise<void> {
    try {
      await this.dataSource.transaction(async (manager) => {
        const [lock]: { locked: boolean }[] = await manager.query(
          `SELECT pg_try_advisory_xact_lock(${AI_SCAN_SWEEP_LOCK}) AS locked`,
        );
        if (!lock?.locked) return;
        await this.matchEndedScans(manager);
        const lapsed = await this.lapseAcceptedRisks(manager);
        if (lapsed > 0) {
          this.logger.log("Lapsed accepted risks on AI scan findings", {
            count: lapsed,
          });
        }
      });
    } catch (err) {
      this.logger.error(
        "AI scan sweep failed",
        err instanceof Error ? err : String(err),
      );
    }
  }

  // Each ended, unmatched scan: carry reviews over, mark new findings, tell the starter.
  private async matchEndedScans(manager: EntityManager): Promise<void> {
    const scans = await manager.find(AiScan, {
      where: { status: In(ENDED), findings_matched_on: IsNull() },
      relations: { organization: true, project: true, created_by: true },
      order: { created_on: "ASC" },
    });
    for (const scan of scans) {
      const findings = await manager.find(AiScanFinding, {
        where: { scan: { id: scan.id } },
        relations: { hypothesis: true, merged_into: true, ticket: true },
      });
      const roots = findings.filter((f) => !f.merged_into);
      const earlier = await manager.find(AiScanFinding, {
        where: {
          merged_into: IsNull(),
          scan: {
            organization: { id: scan.organization.id },
            project: { id: scan.project.id },
            status: In(ENDED),
            created_on: LessThan(scan.created_on),
          },
        },
        relations: { hypothesis: true, scan: true, ticket: true },
        order: { scan: { created_on: "DESC" } },
      });
      for (const finding of roots) {
        const match = earlier.find((e) =>
          isSameFinding(matchable(e), matchable(finding)),
        );
        await manager.update(AiScanFinding, finding.id, { is_new: !match });
        if (match) await this.carryOver(manager, match, finding);
      }
      await manager.update(AiScan, scan.id, {
        findings_matched_on: new Date(),
      });
      if (scan.created_by) {
        const shown = roots.filter((f) => countsAsFound(f)).length;
        await this.notifyFinished(manager, scan, shown);
      }
      this.logger.log("Matched AI scan findings", {
        organizationId: scan.organization.id,
        projectId: scan.project.id,
        aiScanId: scan.id,
        findings: roots.length,
      });
    }
  }

  /**
   * Gives a later finding the earlier one's ticket, and its review if still unreviewed.
   * One marked fixed stays unreviewed, with a review saying it was found again.
   */
  private async carryOver(
    manager: EntityManager,
    from: AiScanFinding,
    to: AiScanFinding,
  ): Promise<void> {
    if (from.ticket && !to.ticket) {
      await manager.update(AiScanFinding, to.id, {
        ticket: { id: from.ticket.id },
      });
    }
    if (from.review_state === AiScanFindingReviewState.UNREVIEWED) return;
    if (to.review_state !== AiScanFindingReviewState.UNREVIEWED) return;
    const latest = await manager.findOne(AiScanFindingReview, {
      where: { finding: { id: from.id } },
      relations: { author: true },
      order: { created_on: "DESC" },
    });
    const foundAgain = from.review_state === AiScanFindingReviewState.FIXED;
    if (!foundAgain) {
      await manager.update(AiScanFinding, to.id, {
        review_state: from.review_state,
        review_expires_on: from.review_expires_on,
      });
    }
    await manager.save(
      manager.create(AiScanFindingReview, {
        finding: { id: to.id },
        state: foundAgain
          ? AiScanFindingReviewState.UNREVIEWED
          : from.review_state,
        note: latest?.note ?? null,
        expires_on: foundAgain ? null : from.review_expires_on,
        author: latest?.author ? { id: latest.author.id } : null,
        source: foundAgain
          ? AiScanFindingReviewSource.FOUND_AGAIN
          : AiScanFindingReviewSource.CARRY_OVER,
        carried_from_scan_on: from.scan.created_on,
        created_on: new Date(),
      }),
    );
  }

  private async notifyFinished(
    manager: EntityManager,
    scan: AiScan,
    findingCount: number,
  ): Promise<void> {
    const findings = `${findingCount} finding${findingCount === 1 ? "" : "s"}`;
    // A stop the service decided, such as no answer for 30 days, says why.
    const stopped = scan.status === AiScanStatus.STOPPED && scan.stop_reason;
    const notification = manager.create(Notification, {
      title: stopped ? "AI scan stopped" : "AI scan finished",
      description: stopped
        ? `The AI scan of ${scan.project.name} stopped: ${scan.stop_reason} ${findings} to review.`
        : `The AI scan of ${scan.project.name} ended (${scan.status}) with ${findings} to review.`,
      type: NotificationType.Info,
      content_type: NotificationContentType.AiScanFinished,
      content: {
        organization_id: scan.organization.id,
        project_id: scan.project.id,
        ai_scan_id: scan.id,
        status: scan.status,
        finding_count: findingCount,
      },
      users: [{ id: scan.created_by!.id }],
    });
    await manager.save(notification);
  }

  // Returns expired accepted risks to unreviewed and records why.
  private async lapseAcceptedRisks(manager: EntityManager): Promise<number> {
    const lapsed: unknown[] = await manager.query(
      `WITH lapsed AS (
         UPDATE ai_scan_finding
           SET review_state = $1, review_expires_on = NULL
         WHERE review_state = $2 AND review_expires_on <= now()
         RETURNING id
       )
       INSERT INTO ai_scan_finding_review ("findingId", state, note, source, created_on)
       SELECT id, $1, 'The accepted risk expired.', $3, now() FROM lapsed
       RETURNING id`,
      [
        AiScanFindingReviewState.UNREVIEWED,
        AiScanFindingReviewState.ACCEPTED_RISK,
        AiScanFindingReviewSource.EXPIRY,
      ],
    );
    return lapsed.length;
  }
}
