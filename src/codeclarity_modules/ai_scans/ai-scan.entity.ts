import { ApiProperty } from "@nestjs/swagger";
import { Expose } from "class-transformer";
import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Relation,
} from "typeorm";

import type { Analysis } from "../../base_modules/analyses/analysis.entity";
import type { Organization } from "../../base_modules/organizations/organization.entity";
import type { Project } from "../../base_modules/projects/project.entity";
import type { User } from "../../base_modules/users/users.entity";

import type { AiScanEndpoint } from "./ai-scan-endpoint.entity";
import type { AiScanEndpointKind, PriceTable } from "./ai-scan-endpoint.types";
import { AiScanMode, AiScanStatus } from "./ai-scans.types";

/** Endpoint settings a scan freezes at start; the service runs the scan with them. */
export interface FrozenEndpoint {
  id: string;
  name: string;
  kind: AiScanEndpointKind;
  model: string;
  baseUrl: string;
  contextLength: number | null;
  maxConcurrentScans: number;
  // Hosted endpoints only; the key is never frozen, the service reads it at every request.
  priceTable?: PriceTable;
  maxCostPerScanUsd?: number;
  consentId?: string;
}

/** One AI scan of a project; the AI scan service runs it step by step. */
@Entity()
@Index(["project"])
@Index(["status", "created_on"])
export class AiScan {
  @ApiProperty()
  @Expose()
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @ManyToOne("Organization", { nullable: false, onDelete: "CASCADE" })
  organization!: Relation<Organization>;

  @ManyToOne("Project", { nullable: false, onDelete: "CASCADE" })
  project!: Relation<Project>;

  // The finished analysis whose checkout the scan copied.
  @ManyToOne("Analysis", { nullable: true, onDelete: "SET NULL" })
  analysis?: Relation<Analysis> | null;

  @ManyToOne("User", { nullable: true, onDelete: "SET NULL" })
  created_by?: Relation<User> | null;

  @ApiProperty({ enum: AiScanMode })
  @Expose()
  @Column({ type: "varchar", length: 20 })
  mode!: AiScanMode;

  @ApiProperty({ enum: AiScanStatus })
  @Expose()
  @Column({ type: "varchar", length: 30 })
  status!: AiScanStatus;

  // The kind of the step in flight.
  @ApiProperty({ required: false, nullable: true })
  @Expose()
  @Column({ type: "varchar", length: 30, nullable: true })
  stage!: string | null;

  // Sequence number of the step in flight; a step message for another number is dropped.
  @Column({ type: "integer", default: 0 })
  step_seq!: number;

  @Column({ type: "jsonb", nullable: true })
  next_step!: Record<string, string> | null;

  @Column({ type: "boolean", default: false })
  stop_requested!: boolean;

  // The endpoint the scan was started on; its settings are frozen in `endpoint`.
  @ManyToOne("AiScanEndpoint", { nullable: true, onDelete: "SET NULL" })
  @JoinColumn({ name: "endpointId" })
  endpoint_row?: Relation<AiScanEndpoint> | null;

  // The endpoint settings the scan runs with, frozen at start.
  @Column({ type: "jsonb", nullable: true })
  endpoint!: FrozenEndpoint | null;

  // What a hosted scan has spent so far; the service adds each model turn's cost.
  @ApiProperty({
    nullable: true,
    type: Number,
    description: "Running cost in USD on a hosted endpoint; null otherwise.",
  })
  @Expose()
  @Column({ type: "double precision", default: 0 })
  cost_usd!: number | null;

  @ApiProperty({ required: false, nullable: true })
  @Expose()
  @Column({ type: "varchar", length: 64, nullable: true })
  source_commit!: string | null;

  @Column({ type: "character", length: 64, nullable: true })
  source_sha256!: string | null;

  // Progress-line fields; empty until the pipeline reports them.
  @ApiProperty({ required: false, nullable: true })
  @Expose()
  @Column({ type: "jsonb", nullable: true })
  progress!: Record<string, unknown> | null;

  @ApiProperty({ required: false, nullable: true })
  @Expose()
  @Column({ type: "varchar", length: 500, nullable: true })
  failure_reason!: string | null;

  @ApiProperty()
  @Expose()
  @Column("timestamptz")
  created_on!: Date;

  @ApiProperty({ required: false, nullable: true })
  @Expose()
  @Column({ type: "timestamptz", nullable: true })
  started_on!: Date | null;

  @ApiProperty({ required: false, nullable: true })
  @Expose()
  @Column({ type: "timestamptz", nullable: true })
  ended_on!: Date | null;

  @Column({ type: "timestamptz", nullable: true })
  heartbeat_at!: Date | null;

  // Time spent inside steps; waiting at a checkpoint does not count toward the 48 h cap.
  @ApiProperty()
  @Expose()
  @Column({
    type: "bigint",
    default: 0,
    transformer: {
      to: (value: number | undefined) => value,
      from: (value: string | null) => (value === null ? 0 : Number(value)),
    },
  })
  running_ms!: number;

  // Why the scan stopped: by a user, the time cap, and later reasons.
  @ApiProperty({ required: false, nullable: true })
  @Expose()
  @Column({ type: "varchar", length: 200, nullable: true })
  stop_reason!: string | null;

  @ManyToOne("User", { nullable: true, onDelete: "SET NULL" })
  stopped_by?: Relation<User> | null;

  // Claims of the step in flight; the service drops a duplicate while a claim is alive.
  @Column({ type: "integer", default: 0 })
  step_attempt!: number;

  // When the service's reaper last republished a quiet step.
  @Column({ type: "timestamptz", nullable: true })
  requeued_at!: Date | null;

  // Duration of each model-driven step, for the progress estimate.
  @Column({ type: "jsonb", default: () => "'[]'" })
  probe_ms!: number[];

  // The service's companion pipeline state; never sent to clients.
  @Column({ type: "jsonb", nullable: true })
  pipeline!: Record<string, unknown> | null;
  // When the service's reaper deleted the record and source archive; rows and findings stay.
  @ApiProperty({ required: false, nullable: true })
  @Expose()
  @Column({ type: "timestamptz", nullable: true })
  record_deleted_at!: Date | null;

  // When the ended scan's findings took earlier reviews and New marks, and its starter was told.
  @Column({ type: "timestamptz", nullable: true })
  findings_matched_on!: Date | null;
}

/** A scan as the API serves it, with its finding counts and links. */
/** Who gave the consent a hosted scan runs under, and when. */
export class AiScanConsentSummary {
  @ApiProperty()
  @Expose()
  id!: string;

  @ApiProperty({ nullable: true, type: String, description: "Their name." })
  @Expose()
  given_by!: string | null;

  @ApiProperty()
  @Expose()
  given_on!: Date;
}

export class AiScanView extends AiScan {
  @ApiProperty({ required: false, nullable: true })
  @Expose()
  analysis_id!: string | null;

  @ApiProperty({ description: "Findings the default list shows." })
  @Expose()
  finding_count!: number;

  @ApiProperty()
  @Expose()
  new_finding_count!: number;

  @ApiProperty({ required: false, nullable: true })
  @Expose()
  latest_analysis_commit?: string | null;

  @ApiProperty({
    required: false,
    nullable: true,
    description:
      "Prefix of a file link at the scanned commit on GitHub or GitLab; append <file>#L<line>.",
  })
  @Expose()
  link_base?: string | null;

  @ApiProperty({
    nullable: true,
    description: "When the waiting checkpoint was shown; null unless waiting.",
  })
  @Expose()
  waiting_since!: Date | null;

  @ApiProperty({ description: "Whether the requesting user started the scan." })
  @Expose()
  started_by_me!: boolean;

  @ApiProperty({
    nullable: true,
    type: Number,
    description:
      "The scan's cost cap in USD on a hosted endpoint; null otherwise.",
  })
  @Expose()
  cost_cap_usd!: number | null;

  @ApiProperty({
    nullable: true,
    description:
      "A queued scan's place among all queued scans, 1 being next; null unless queued.",
  })
  @Expose()
  queue_position!: number | null;

  @ApiProperty({
    nullable: true,
    type: AiScanConsentSummary,
    description:
      "The consent a hosted scan runs under; null on local endpoints.",
  })
  @Expose()
  consent!: AiScanConsentSummary | null;
}
