import {
  Column,
  Entity,
  Index,
  ManyToOne,
  PrimaryGeneratedColumn,
  Relation,
} from "typeorm";

import type { User } from "../../base_modules/users/users.entity";

import type { AiScanFinding } from "./ai-scan-finding.entity";
import {
  AiScanFindingReviewSource,
  AiScanFindingReviewState,
} from "./ai-scans.types";

/** One change of a finding's review state, kept as history. */
@Entity()
@Index(["finding", "created_on"])
export class AiScanFindingReview {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @ManyToOne("AiScanFinding", { nullable: false, onDelete: "CASCADE" })
  finding!: Relation<AiScanFinding>;

  @Column({ type: "varchar", length: 20 })
  state!: AiScanFindingReviewState;

  @Column({ type: "text", nullable: true })
  note!: string | null;

  @Column({ type: "timestamptz", nullable: true })
  expires_on!: Date | null;

  // Null for changes CodeClarity made, such as an expiry.
  @ManyToOne("User", { nullable: true, onDelete: "SET NULL" })
  author?: Relation<User> | null;

  @Column({ type: "varchar", length: 20 })
  source!: AiScanFindingReviewSource;

  // When the earlier scan whose review this one carries over was started.
  @Column({ type: "timestamptz", nullable: true })
  carried_from_scan_on!: Date | null;

  @Column("timestamptz")
  created_on!: Date;
}
