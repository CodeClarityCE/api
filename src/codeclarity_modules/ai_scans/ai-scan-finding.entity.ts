import {
  Column,
  Entity,
  ManyToOne,
  PrimaryGeneratedColumn,
  Relation,
  Unique,
} from "typeorm";

import type { Ticket } from "../tickets/ticket.entity";

import type { AiScan } from "./ai-scan.entity";
import type { AiScanHypothesis } from "./ai-scan-hypothesis.entity";
import { AiScanFindingReviewState } from "./ai-scans.types";

/** A flaw a probe reported, with the verifier's verdict. */
@Entity()
@Unique(["scan", "key"])
export class AiScanFinding {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @ManyToOne("AiScan", { nullable: false, onDelete: "CASCADE" })
  scan!: Relation<AiScan>;

  @ManyToOne("AiScanHypothesis", { nullable: true, onDelete: "SET NULL" })
  hypothesis?: Relation<AiScanHypothesis> | null;

  // Scan-wide id, never renumbered, such as F3.
  @Column({ type: "varchar", length: 20 })
  key!: string;

  // The finding this one was merged into, if any.
  @ManyToOne("AiScanFinding", { nullable: true, onDelete: "SET NULL" })
  merged_into?: Relation<AiScanFinding> | null;

  @Column({ type: "varchar", length: 120, nullable: true })
  summary!: string | null;

  @Column({ type: "varchar", length: 20, nullable: true })
  cwe!: string | null;

  @Column({ type: "varchar", length: 10, nullable: true })
  severity!: string | null;

  @Column({ type: "varchar", length: 10, nullable: true })
  confidence!: string | null;

  @Column({ type: "varchar", length: 1000, nullable: true })
  file!: string | null;

  @Column({ type: "integer", nullable: true })
  line!: number | null;

  @Column({ type: "varchar", length: 20, nullable: true })
  verdict!: string | null;

  // Explanation, source to sink and citations, shown behind "why".
  @Column({ type: "jsonb", nullable: true })
  detail!: Record<string, unknown> | null;

  // The latest review; its history is in ai_scan_finding_review.
  @Column({
    type: "varchar",
    length: 20,
    default: AiScanFindingReviewState.UNREVIEWED,
  })
  review_state!: AiScanFindingReviewState;

  // When an accepted risk lapses back to unreviewed.
  @Column({ type: "timestamptz", nullable: true })
  review_expires_on!: Date | null;

  // The ticket tracking this finding; later scans of the same finding keep it.
  @ManyToOne("Ticket", { nullable: true, onDelete: "SET NULL" })
  ticket?: Relation<Ticket> | null;

  // True when no earlier scan of the project had this finding; null until matched.
  @Column({ type: "boolean", nullable: true })
  is_new!: boolean | null;

  @Column("timestamptz")
  created_on!: Date;
}
