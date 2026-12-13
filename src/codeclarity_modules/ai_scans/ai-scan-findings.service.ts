import { Injectable } from "@nestjs/common";
import { InjectDataSource, InjectRepository } from "@nestjs/typeorm";
import { DataSource, Repository } from "typeorm";

import { AuthenticatedUser } from "src/base_modules/auth/auth.types";
import { MemberRole } from "src/base_modules/organizations/memberships/orgMembership.types";
import {
  MembershipsRepository,
  OrganizationsRepository,
} from "src/base_modules/shared/repositories";
import { expiryProblem } from "src/codeclarity_modules/exceptions/exception-expiry";
import {
  dueDateFor,
  targetsOf,
} from "src/codeclarity_modules/tickets/service-level-targets";
import {
  Ticket,
  TicketPriority,
  TicketStatus,
  TicketType,
} from "src/codeclarity_modules/tickets/ticket.entity";
import {
  TicketEvent,
  TicketEventType,
} from "src/codeclarity_modules/tickets/ticket-event.entity";
import { EntityNotFound } from "src/types/error.types";
import { ownValue } from "src/utils/own-value";

import { AiScanFinding } from "./ai-scan-finding.entity";
import { AiScanFindingReview } from "./ai-scan-finding-review.entity";
import {
  type FindingAdvice,
  type FindingCitation,
  type FindingRow,
  type FindingStep,
  type LatestReview,
  parseDetail,
  toRow,
} from "./ai-scan-finding-view";
import { toSarif } from "./ai-scan-sarif";
import {
  InvalidReviewExpiry,
  ReviewStatementRequired,
} from "./ai-scans.errors";
import { AiScansService } from "./ai-scans.service";
import {
  AiScanFindingReviewBody,
  AiScanFindingReviewSource,
  AiScanFindingReviewState,
  AiScanFindingTicketBody,
} from "./ai-scans.types";

export interface FindingReviewView {
  id: string;
  state: string;
  note: string | null;
  expires_on: Date | null;
  author: { id: string; name: string } | null;
  source: string;
  carried_from_scan_on: Date | null;
  created_on: Date;
}

export interface FindingPage extends FindingRow {
  explanation: string | null;
  source_to_sink: FindingStep[];
  citations: FindingCitation[];
  verifier: { summary: string; reason: string } | null;
  advice: FindingAdvice | null;
  // The ticket tracking this finding, possibly made in an earlier scan.
  ticket: { id: string; title: string; status: TicketStatus } | null;
  how_found: {
    slice: { key: string; title: string } | null;
    hypothesis: { key: string; summary: string | null; focus: string } | null;
    pass: number | null;
    verifier: string | null;
  };
  reviews: FindingReviewView[];
}

/** The finding's ticket, and whether this call made it. */
export interface FindingTicket {
  created: boolean;
  ticket_id: string;
}

const PRIORITY_OF_SEVERITY: Record<string, TicketPriority> = {
  critical: TicketPriority.CRITICAL,
  high: TicketPriority.HIGH,
  medium: TicketPriority.MEDIUM,
};

export interface FindingList {
  findings: FindingRow[];
}

// Orders F2 before F10.
const keyOrder = (a: AiScanFinding, b: AiScanFinding): number =>
  a.key.localeCompare(b.key, undefined, { numeric: true });

/** Reads and reviews the findings of an AI scan. */
@Injectable()
export class AiScanFindingsService {
  constructor(
    private readonly scansService: AiScansService,
    private readonly membershipsRepository: MembershipsRepository,
    private readonly organizationsRepository: OrganizationsRepository,
    @InjectDataSource("codeclarity") private readonly dataSource: DataSource,
    @InjectRepository(AiScanFinding, "codeclarity")
    private readonly findings: Repository<AiScanFinding>,
    @InjectRepository(AiScanFindingReview, "codeclarity")
    private readonly reviews: Repository<AiScanFindingReview>,
  ) {}

  // Every finding of the scan, with the keys merged into each.
  private async scanFindings(
    scanId: string,
  ): Promise<{ roots: AiScanFinding[]; members: Map<string, string[]> }> {
    const all = await this.findings.find({
      where: { scan: { id: scanId } },
      relations: { merged_into: true },
    });
    all.sort(keyOrder);
    const members = new Map<string, string[]>();
    for (const f of all) {
      if (!f.merged_into) continue;
      const keys = members.get(f.merged_into.id) ?? [];
      keys.push(f.key);
      members.set(f.merged_into.id, keys);
    }
    return { roots: all.filter((f) => !f.merged_into), members };
  }

  // Each finding's latest review: what wrote it and the earlier scan it came from.
  private async latestReviews(
    findingIds: string[],
  ): Promise<Map<string, LatestReview>> {
    if (findingIds.length === 0) return new Map();
    const rows: (LatestReview & { finding_id: string })[] =
      await this.reviews.query(
        `SELECT DISTINCT ON ("findingId") "findingId" AS finding_id, source, carried_from_scan_on
         FROM ai_scan_finding_review
         WHERE "findingId" = ANY($1)
         ORDER BY "findingId", created_on DESC`,
        [findingIds],
      );
    return new Map(rows.map((r) => [r.finding_id, r]));
  }

  /** Every finding of the scan, with the keys merged into each. */
  async list(
    orgId: string,
    projectId: string,
    scanId: string,
    user: AuthenticatedUser,
  ): Promise<FindingList> {
    await this.scansService.get(orgId, projectId, scanId, user);
    const { roots, members } = await this.scanFindings(scanId);
    const latest = await this.latestReviews(roots.map((f) => f.id));
    return {
      findings: roots.map((f) =>
        toRow(f, members.get(f.id) ?? [], latest.get(f.id) ?? null),
      ),
    };
  }

  // The scan's finding with this uuid or key; a merged member resolves to its root.
  private async findRoot(scanId: string, ref: string): Promise<AiScanFinding> {
    const isUuid = /^[0-9a-f-]{36}$/i.test(ref);
    let finding = await this.findings.findOne({
      where: { scan: { id: scanId }, ...(isUuid ? { id: ref } : { key: ref }) },
      relations: { merged_into: true },
    });
    if (finding?.merged_into) {
      finding = await this.findings.findOne({
        where: { id: finding.merged_into.id },
        relations: { merged_into: true },
      });
    }
    if (!finding) throw new EntityNotFound();
    return finding;
  }

  private async history(findingId: string): Promise<FindingReviewView[]> {
    const rows = await this.reviews.find({
      where: { finding: { id: findingId } },
      relations: { author: true },
      order: { created_on: "DESC" },
    });
    return rows.map((r) => ({
      id: r.id,
      state: r.state,
      note: r.note,
      expires_on: r.expires_on,
      author: r.author
        ? {
            id: r.author.id,
            name: `${r.author.first_name} ${r.author.last_name}`.trim(),
          }
        : null,
      source: r.source,
      carried_from_scan_on: r.carried_from_scan_on,
      created_on: r.created_on,
    }));
  }

  /** One finding with its explanation, evidence, lineage and review history. */
  async get(
    orgId: string,
    projectId: string,
    scanId: string,
    ref: string,
    user: AuthenticatedUser,
  ): Promise<FindingPage> {
    await this.scansService.get(orgId, projectId, scanId, user);
    const root = await this.findRoot(scanId, ref);
    const finding = await this.findings.findOneOrFail({
      where: { id: root.id },
      relations: { hypothesis: { slice: true }, ticket: true },
    });
    const members = await this.findings.find({
      where: { merged_into: { id: finding.id } },
    });
    const reviews = await this.history(finding.id);
    const detail = parseDetail(finding.detail);
    const hypothesis = finding.hypothesis ?? null;
    return {
      ...toRow(
        finding,
        members.sort(keyOrder).map((m) => m.key),
        reviews[0] ?? null,
      ),
      explanation: detail.explanation,
      source_to_sink: detail.source_to_sink,
      citations: detail.citations,
      verifier: detail.verifier
        ? { summary: detail.verifier.summary, reason: detail.verifier.reason }
        : null,
      advice: detail.advice,
      ticket: finding.ticket
        ? {
            id: finding.ticket.id,
            title: finding.ticket.title,
            status: finding.ticket.status,
          }
        : null,
      how_found: {
        slice: hypothesis?.slice
          ? { key: hypothesis.slice.key, title: hypothesis.slice.title }
          : null,
        hypothesis: hypothesis
          ? {
              key: hypothesis.key,
              summary: hypothesis.summary,
              focus: hypothesis.focus,
            }
          : null,
        pass: detail.pass,
        verifier: detail.verifier?.probe ?? null,
      },
      reviews,
    };
  }

  /** A finding's review history, newest first. */
  async reviewHistory(
    orgId: string,
    projectId: string,
    scanId: string,
    ref: string,
    user: AuthenticatedUser,
  ): Promise<FindingReviewView[]> {
    await this.scansService.get(orgId, projectId, scanId, user);
    const finding = await this.findRoot(scanId, ref);
    return this.history(finding.id);
  }

  /** Records a review; Accepted risk needs ADMIN as exceptions do, the rest USER. */
  async review(
    orgId: string,
    projectId: string,
    scanId: string,
    ref: string,
    body: AiScanFindingReviewBody,
    user: AuthenticatedUser,
  ): Promise<string> {
    await this.scansService.get(orgId, projectId, scanId, user);
    const acceptedRisk = body.state === AiScanFindingReviewState.ACCEPTED_RISK;
    await this.membershipsRepository.hasRequiredRole(
      orgId,
      user.userId,
      acceptedRisk ? MemberRole.ADMIN : MemberRole.USER,
    );
    const note = body.note?.trim() ? body.note.trim() : null;
    const needsStatement =
      acceptedRisk || body.state === AiScanFindingReviewState.FALSE_POSITIVE;
    if (needsStatement && !note) throw new ReviewStatementRequired();
    const expiresOn =
      acceptedRisk && body.expires_on ? new Date(body.expires_on) : null;
    if (acceptedRisk && expiryProblem(true, expiresOn)) {
      throw new InvalidReviewExpiry();
    }
    const finding = await this.findRoot(scanId, ref);
    return this.dataSource.transaction(async (manager) => {
      await manager.update(AiScanFinding, finding.id, {
        review_state: body.state,
        review_expires_on: expiresOn,
      });
      const saved = await manager.save(
        manager.create(AiScanFindingReview, {
          finding: { id: finding.id },
          state: body.state,
          note,
          expires_on: expiresOn,
          author: { id: user.userId },
          source: AiScanFindingReviewSource.USER,
          carried_from_scan_on: null,
          created_on: new Date(),
        }),
      );
      return saved.id;
    });
  }

  /**
   * Makes a ticket of the finding with the given description, or returns the ticket
   * it already has, possibly from an earlier scan.
   */
  async createTicket(
    orgId: string,
    projectId: string,
    scanId: string,
    ref: string,
    body: AiScanFindingTicketBody,
    user: AuthenticatedUser,
  ): Promise<FindingTicket> {
    // Needs USER on the project, as reviews and remediation tickets do.
    await this.scansService.get(orgId, projectId, scanId, user);
    const organization =
      await this.organizationsRepository.getOrganizationById(orgId);
    if (!organization) throw new EntityNotFound();
    const root = await this.findRoot(scanId, ref);
    return this.dataSource.transaction(async (manager) => {
      // Locks the row so two clicks make one ticket.
      const finding = await manager.findOneOrFail(AiScanFinding, {
        where: { id: root.id },
        lock: { mode: "pessimistic_write" },
        loadRelationIds: { relations: ["ticket"] },
      });
      const existing = finding.ticket as unknown as string | null;
      if (existing) return { created: false, ticket_id: existing };
      const severity = finding.severity?.toLowerCase() ?? null;
      const now = new Date();
      const ticket = await manager.getRepository(Ticket).save({
        title: (finding.summary ?? `AI scan finding ${finding.key}`).slice(
          0,
          200,
        ),
        description: body.description,
        status: TicketStatus.OPEN,
        priority:
          (severity ? ownValue(PRIORITY_OF_SEVERITY, severity) : undefined) ??
          TicketPriority.LOW,
        type: TicketType.AI_FINDING,
        ...(severity ? { severity_class: severity.toUpperCase() } : {}),
        due_date: dueDateFor(undefined, targetsOf(organization), severity, now),
        created_on: now,
        project: { id: projectId },
        organization: { id: orgId },
        created_by: { id: user.userId },
      } as Partial<Ticket>);
      await manager.getRepository(TicketEvent).save({
        ticket,
        event_type: TicketEventType.CREATED,
        event_data: {
          source: "manual",
          ai_scan_id: scanId,
          ai_finding_key: finding.key,
        },
        performed_by: { id: user.userId },
        created_on: now,
      } as Partial<TicketEvent>);
      await manager.update(AiScanFinding, finding.id, {
        ticket: { id: ticket.id },
      });
      return { created: true, ticket_id: ticket.id };
    });
  }

  /** The scan's findings as a SARIF 2.1.0 log. */
  async sarif(
    orgId: string,
    projectId: string,
    scanId: string,
    user: AuthenticatedUser,
  ): Promise<Record<string, unknown>> {
    const scan = await this.scansService.get(orgId, projectId, scanId, user);
    const { roots } = await this.scanFindings(scanId);
    const notes: { finding_id: string; note: string | null }[] =
      roots.length === 0
        ? []
        : await this.reviews.query(
            `SELECT DISTINCT ON ("findingId") "findingId" AS finding_id, note
             FROM ai_scan_finding_review
             WHERE "findingId" = ANY($1)
             ORDER BY "findingId", created_on DESC`,
            [roots.map((f) => f.id)],
          );
    const noteOf = new Map(notes.map((n) => [n.finding_id, n.note]));
    return toSarif(
      scan,
      roots.map((finding) => ({
        finding,
        note: noteOf.get(finding.id) ?? null,
      })),
    );
  }
}
