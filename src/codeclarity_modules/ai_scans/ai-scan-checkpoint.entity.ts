import { ApiProperty, OmitType } from "@nestjs/swagger";
import { Expose } from "class-transformer";
import {
  Column,
  Entity,
  ManyToOne,
  PrimaryGeneratedColumn,
  Relation,
  Unique,
} from "typeorm";

import type { User } from "../../base_modules/users/users.entity";

import type { AiScan } from "./ai-scan.entity";
import { AiScanCheckpointStatus } from "./ai-scans.types";

/** A pause where a scan waits for a person's decisions. */
@Entity()
@Unique(["scan", "seq"])
export class AiScanCheckpoint {
  @ApiProperty()
  @Expose()
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @ManyToOne("AiScan", { nullable: false, onDelete: "CASCADE" })
  scan!: Relation<AiScan>;

  @ApiProperty()
  @Expose()
  @Column({ type: "integer" })
  seq!: number;

  // recon, triage, iteration or findings.
  @ApiProperty()
  @Expose()
  @Column({ type: "varchar", length: 20 })
  kind!: string;

  @ApiProperty({ enum: AiScanCheckpointStatus })
  @Expose()
  @Column({ type: "varchar", length: 20 })
  status!: AiScanCheckpointStatus;

  // Items, suggestions and progress line, as shown.
  @ApiProperty()
  @Expose()
  @Column({ type: "jsonb" })
  view!: Record<string, unknown>;

  // Each decision with whether it was suggested or typed.
  @ApiProperty({ required: false, nullable: true })
  @Expose()
  @Column({ type: "jsonb", nullable: true })
  decision!: Record<string, unknown> | null;

  @ManyToOne("User", { nullable: true, onDelete: "SET NULL" })
  answered_by?: Relation<User> | null;

  @ApiProperty({ required: false, nullable: true })
  @Expose()
  @Column({ type: "timestamptz", nullable: true })
  answered_on!: Date | null;

  // Time from showing the checkpoint to the answer.
  @Column({ type: "integer", nullable: true })
  decision_ms!: number | null;

  // How many "why" explanations were opened before answering.
  @Column({ type: "integer", nullable: true })
  why_count!: number | null;

  @ApiProperty()
  @Expose()
  @Column("timestamptz")
  created_on!: Date;
}

/** Who answered a checkpoint or skipped a hypothesis, as the Live tab shows it. */
export class AiScanCheckpointDecider {
  @ApiProperty()
  @Expose()
  id!: string;

  @ApiProperty()
  @Expose()
  name!: string;
}

/** A checkpoint with who answered it; null when nobody did or the service answered itself. */
export class AiScanCheckpointView extends OmitType(AiScanCheckpoint, [
  "answered_by",
] as const) {
  @ApiProperty({ type: AiScanCheckpointDecider, nullable: true })
  @Expose()
  answered_by!: AiScanCheckpointDecider | null;
}
