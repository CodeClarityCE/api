import { Injectable } from "@nestjs/common";
import { InjectDataSource, InjectRepository } from "@nestjs/typeorm";
import { DataSource, Repository } from "typeorm";

import { AuthenticatedUser } from "src/base_modules/auth/auth.types";
import { MemberRole } from "src/base_modules/organizations/memberships/orgMembership.types";
import { MembershipsRepository } from "src/base_modules/shared/repositories";
import { expiryProblem } from "src/codeclarity_modules/exceptions/exception-expiry";
import { EntityNotFound } from "src/types/error.types";

import { AiScanFinding } from "./ai-scan-finding.entity";
import { AiScanFindingReview } from "./ai-scan-finding-review.entity";
import {
  type FindingCitation,
  type FindingRow,
  type FindingStep,
  hiddenBehind,
  type ListToggle,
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
} from "./ai-scans.types";

export interface FindingListOptions {
  showRefuted: boolean;
  showReviewed: boolean;
  newOnly: boolean;
}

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
  how_found: {
    slice: { key: string; title: string } | null;
    hypothesis: { key: string; summary: string | null; focus: string } | null;
    pass: number | null;
    verifier: string | null;
  };
  reviews: FindingReviewView[];
}

export interface FindingList {
  findings: FindingRow[];
  hidden: Record<ListToggle, number>;
  new_count: number;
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

  // When the earlier scan each carried-over finding took its review from was started.
  private async carriedFrom(findingIds: string[]): Promise<Map<string, Date>> {
    if (findingIds.length === 0) return new Map();
    const rows: { finding_id: string; carried_from_scan_on: Date }[] =
      await this.reviews.query(
        `SELECT DISTINCT ON ("findingId") "findingId" AS finding_id, carried_from_scan_on
         FROM ai_scan_finding_review
         WHERE "findingId" = ANY($1)
         ORDER BY "findingId", created_on DESC`,
        [findingIds],
      );
    return new Map(
      rows
        .filter((r) => r.carried_from_scan_on !== null)
        .map((r) => [r.finding_id, r.carried_from_scan_on]),
    );
  }

  /** The scan's findings as the Findings tab lists them, with what each toggle would add. */
  async list(
    orgId: string,
    projectId: string,
    scanId: string,
    options: FindingListOptions,
    user: AuthenticatedUser,
  ): Promise<FindingList> {
    await this.scansService.get(orgId, projectId, scanId, user);
    const { roots, members } = await this.scanFindings(scanId);
    const hidden: Record<ListToggle, number> = {
      reviewed: 0,
      refuted_unverified: 0,
    };
    const shown: AiScanFinding[] = [];
    for (const finding of roots) {
      const toggles = hiddenBehind(finding);
      for (const toggle of toggles) hidden[toggle] += 1;
      const visible = toggles.every((t) =>
        t === "reviewed" ? options.showReviewed : options.showRefuted,
      );
      if (visible && (!options.newOnly || finding.is_new === true)) {
        shown.push(finding);
      }
    }
    const carried = await this.carriedFrom(shown.map((f) => f.id));
    return {
      findings: shown.map((f) =>
        toRow(f, members.get(f.id) ?? [], carried.get(f.id) ?? null),
      ),
      hidden,
      new_count: roots.filter((f) => f.is_new === true).length,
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
      relations: { hypothesis: { slice: true } },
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
        reviews[0]?.carried_from_scan_on ?? null,
      ),
      explanation: detail.explanation,
      source_to_sink: detail.source_to_sink,
      citations: detail.citations,
      verifier: detail.verifier
        ? { summary: detail.verifier.summary, reason: detail.verifier.reason }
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
