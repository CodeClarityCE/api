import {
  Column,
  Entity,
  ManyToOne,
  PrimaryGeneratedColumn,
  Relation,
  Unique,
} from "typeorm";

import type { AiScan } from "./ai-scan.entity";
import type { AiScanSlice } from "./ai-scan-slice.entity";

/** A suspected flaw triage gave for a slice. */
@Entity()
@Unique(["scan", "key"])
export class AiScanHypothesis {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @ManyToOne("AiScan", { nullable: false, onDelete: "CASCADE" })
  scan!: Relation<AiScan>;

  @ManyToOne("AiScanSlice", { nullable: false, onDelete: "CASCADE" })
  slice!: Relation<AiScanSlice>;

  // Scan-wide id shown to users, such as H4.
  @Column({ type: "varchar", length: 20 })
  key!: string;

  @Column({ type: "varchar", length: 40 })
  focus!: string;

  @Column({ type: "varchar", length: 120, nullable: true })
  summary!: string | null;

  @Column({ type: "real", nullable: true })
  likelihood!: number | null;

  @Column({ type: "varchar", length: 10, nullable: true })
  severity!: string | null;

  // Rule (=) and model (~) overlaps with other items.
  @Column({ type: "jsonb", default: () => "'[]'" })
  overlap!: { key: string; by: "rule" | "model" }[];

  @Column({ type: "varchar", length: 20 })
  status!: string;

  @Column("timestamptz")
  created_on!: Date;
}
