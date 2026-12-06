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
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @ManyToOne("AiScan", { nullable: false, onDelete: "CASCADE" })
  scan!: Relation<AiScan>;

  @Column({ type: "integer" })
  seq!: number;

  // recon, triage, iteration or findings.
  @Column({ type: "varchar", length: 20 })
  kind!: string;

  @Column({ type: "varchar", length: 20 })
  status!: AiScanCheckpointStatus;

  // Items, suggestions and progress line, as shown.
  @Column({ type: "jsonb" })
  view!: Record<string, unknown>;

  // Each decision with whether it was suggested or typed.
  @Column({ type: "jsonb", nullable: true })
  decision!: Record<string, unknown> | null;

  @ManyToOne("User", { nullable: true, onDelete: "SET NULL" })
  answered_by?: Relation<User> | null;

  @Column({ type: "timestamptz", nullable: true })
  answered_on!: Date | null;

  @Column("timestamptz")
  created_on!: Date;
}
