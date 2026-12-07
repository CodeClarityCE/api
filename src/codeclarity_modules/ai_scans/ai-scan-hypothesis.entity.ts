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

  // Overlaps with other items: "= H4" by rule, "~ H4" by the model.
  @Column({ type: "jsonb", default: () => "'[]'" })
  overlap!: string[];

  @Column({ type: "varchar", length: 20 })
  status!: string;

  // Reason, source, pick and stop details, as the service wrote them.
  @Column({ type: "jsonb", nullable: true })
  detail!: Record<string, unknown> | null;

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

  @ApiProperty({
    description:
      "proposed, picked, not-picked, rejected, iterating or stopped (its passes ended).",
  })
  @Expose()
  status!: string;

  @ApiProperty({ type: AiScanHypothesisSlice })
  @Expose()
  slice!: AiScanHypothesisSlice;
}
