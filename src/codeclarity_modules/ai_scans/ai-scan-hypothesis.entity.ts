import { ApiProperty } from "@nestjs/swagger";
import { Expose } from "class-transformer";
import {
  Column,
  Entity,
  ManyToOne,
  PrimaryGeneratedColumn,
  Relation,
  Unique,
} from "typeorm";

import type { User } from "src/base_modules/users/users.entity";

import type { AiScan } from "./ai-scan.entity";
import { AiScanCheckpointDecider } from "./ai-scan-checkpoint.entity";
import type { AiScanSlice } from "./ai-scan-slice.entity";
import { AiScanHypothesisStatus } from "./ai-scans.types";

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

  // Overlaps with other items: "= H4" by rule, "~ H4" by the model.
  @Column({ type: "jsonb", default: () => "'[]'" })
  overlap!: string[];

  @Column({ type: "varchar", length: 20 })
  status!: AiScanHypothesisStatus;

  // Reason, source, pick and stop details, as the service wrote them.
  @Column({ type: "jsonb", nullable: true })
  detail!: Record<string, unknown> | null;

  // When a person asked to skip it; the service ends it before it starts or after its current pass.
  @Column({ type: "timestamptz", nullable: true })
  skipped_on!: Date | null;

  @ManyToOne("User", { nullable: true, onDelete: "SET NULL" })
  skipped_by?: Relation<User> | null;

  @Column("timestamptz")
  created_on!: Date;
}

/** The slice a hypothesis is about. */
export class AiScanHypothesisSlice {
  @ApiProperty()
  @Expose()
  key!: string;

  @ApiProperty()
  @Expose()
  title!: string;
}

/** A hypothesis as the Live tab lists it. */
export class AiScanHypothesisView {
  @ApiProperty()
  @Expose()
  key!: string;

  @ApiProperty({ type: String, nullable: true })
  @Expose()
  summary!: string | null;

  @ApiProperty()
  @Expose()
  focus!: string;

  @ApiProperty({ type: String, nullable: true })
  @Expose()
  severity!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: "high, medium or low; null when a person added it.",
  })
  @Expose()
  confidence!: string | null;

  @ApiProperty({ enum: AiScanHypothesisStatus })
  @Expose()
  status!: AiScanHypothesisStatus;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      "Why it is suspected; only for a hypothesis chosen for investigation.",
  })
  @Expose()
  reason!: string | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: "Its place among the hypotheses still to start, from 1.",
  })
  @Expose()
  queue!: number | null;

  @ApiProperty({ description: "The passes it ran, once they ended." })
  @Expose()
  passes!: number;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      "Why its passes ended: verifier-accepted, nothing-new, pass-max, user-skipped or user-stopped.",
  })
  @Expose()
  stop!: string | null;

  @ApiProperty({
    type: Date,
    nullable: true,
    description:
      "When a person asked to skip it; it ends before it starts or after its current pass.",
  })
  @Expose()
  skipped_on!: Date | null;

  @ApiProperty({ type: AiScanCheckpointDecider, nullable: true })
  @Expose()
  skipped_by!: AiScanCheckpointDecider | null;

  @ApiProperty({ type: AiScanHypothesisSlice })
  @Expose()
  slice!: AiScanHypothesisSlice;
}
