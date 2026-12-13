import {
  Column,
  Entity,
  ManyToOne,
  PrimaryGeneratedColumn,
  Relation,
  Unique,
} from "typeorm";

import type { AiScan } from "./ai-scan.entity";
import { AiScanSliceKind } from "./ai-scans.types";

/** A part of the project recon proposed for triage. */
@Entity()
@Unique(["scan", "key"])
export class AiScanSlice {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @ManyToOne("AiScan", { nullable: false, onDelete: "CASCADE" })
  scan!: Relation<AiScan>;

  // Scan-wide id shown to users, such as S3.
  @Column({ type: "varchar", length: 20 })
  key!: string;

  @Column({ type: "varchar", length: 10 })
  kind!: AiScanSliceKind;

  @Column({ type: "varchar", length: 200 })
  title!: string;

  @Column({ type: "varchar", length: 120, nullable: true })
  summary!: string | null;

  @Column({ type: "varchar", length: 20, nullable: true })
  exposure!: string | null;

  @Column({ type: "jsonb", default: () => "'[]'" })
  entry_points!: string[];

  @Column({ type: "integer", nullable: true })
  rank!: number | null;

  @Column({ type: "boolean", default: true })
  kept!: boolean;

  @Column({ type: "text", nullable: true })
  kept_reason!: string | null;

  // Who proposed it: model, harness rule or user.
  @Column({ type: "varchar", length: 10 })
  source!: string;

  @Column("timestamptz")
  created_on!: Date;
}
