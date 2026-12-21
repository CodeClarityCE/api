import { ApiProperty } from "@nestjs/swagger";
import { Expose } from "class-transformer";
import {
  Column,
  Entity,
  ManyToMany,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  Relation,
} from "typeorm";

import { Policy } from "../../codeclarity_modules/policies/policy.entity";
import { Result } from "../../codeclarity_modules/results/result.entity";
import { Analyzer } from "../analyzers/analyzer.entity";
import { Integration } from "../integrations/integrations.entity";
import { Organization } from "../organizations/organization.entity";
import { Project } from "../projects/project.entity";
import { User } from "../users/users.entity";

// The frontend copies AnalysisStatus in frontend/src/codeclarity_components/analyses/analysis.entity.ts.
// The umbrella type-sync check (scripts/type-sync) fails CI when it lacks a value.
export enum AnalysisStatus {
  REQUESTED = "requested",
  TRIGGERED = "triggered",
  STARTED = "started",
  FINISHED = "finished",
  COMPLETED = "completed",
  FAILED = "failed",
  SUCCESS = "success",
  CANCELLED = "cancelled",
  SKIPPED = "skipped",
}

/** The longest branch or tag name an analysis stores. */
export const GIT_REF_MAX_LENGTH = 255;

export interface StageBase {
  name: string;
  version: string;
  config: object;
}

// One step of a stored analysis, keyed as the Go dispatcher and plugins write it.
export interface AnalysisStage {
  Name: string;
  Version: string;
  Status: AnalysisStatus;
  Result: object | null;
  Config: object;
  Started_on?: string;
  Ended_on?: string;
}

@Entity()
export class Analysis {
  @ApiProperty()
  @Expose()
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @ApiProperty()
  @Expose()
  @Column("timestamptz")
  created_on!: Date;

  @Column("jsonb")
  config!: Record<string, Record<string, unknown>>;

  @Column({
    nullable: true,
  })
  stage!: number;

  @ApiProperty()
  @Expose()
  @Column()
  status!: AnalysisStatus;

  @ApiProperty()
  @Expose()
  @Column("jsonb")
  steps!: AnalysisStage[][];

  @Column("timestamptz", { nullable: true })
  started_on?: Date;

  @Column("timestamptz", { nullable: true })
  ended_on?: Date;

  @ApiProperty()
  @Expose()
  @Column({
    length: GIT_REF_MAX_LENGTH,
  })
  branch!: string;

  @ApiProperty()
  @Expose()
  @Column({
    type: "varchar",
    length: GIT_REF_MAX_LENGTH,
    nullable: true,
  })
  tag?: string;

  @Column({
    type: "varchar",
    length: 64,
    nullable: true,
  })
  commit_hash?: string;

  /**
   * Why the analysis was marked failed, written by the backend service that
   * failed it (e.g. downloader clone/checkout errors). Null unless failed;
   * the writer truncates to fit the column.
   */
  @ApiProperty()
  @Expose()
  @Column({
    type: "varchar",
    length: 500,
    nullable: true,
  })
  failure_reason?: string;

  /** When its vulnerability instance rows were written; null until then */
  @Column("timestamptz", { nullable: true })
  vulnerability_instances_stored_on?: Date | null;

  /** Whether those rows came from a vuln-finder result */
  @Column("boolean", { default: false })
  vulnerability_instances_have_results?: boolean;

  /** Exceptions match the stored instance rows, so they apply once those are written. */
  @ApiProperty({
    type: Boolean,
    description:
      "Whether exceptions apply to its vulnerability results yet. Turns true shortly after the analysis succeeds (status completed or success), even when it has no vulnerability results. Stays false when the analysis fails or is cancelled, so wait for it only after a success. Also turns true for the analyses of an experiment, but exceptions never apply to those.",
  })
  @Expose()
  get exceptions_applied(): boolean {
    return Boolean(this.vulnerability_instances_stored_on);
  }

  // Foreign keys
  @ManyToMany(() => Policy, (policy) => policy.analyses)
  policies!: Relation<Policy[]>;

  @ManyToOne(() => Project, (project) => project.analyses)
  project!: Relation<Project>;

  @ApiProperty()
  @Expose()
  @ManyToOne(() => Analyzer, (analyzer) => analyzer.analyses)
  analyzer!: Relation<Analyzer>;

  @OneToMany(() => Result, (result) => result.analysis, { cascade: true })
  results!: Relation<Result[]>;

  @ManyToOne(() => Organization, (organization) => organization.analyses)
  organization!: Relation<Organization>;

  @ManyToOne(() => Integration, (integration) => integration.analyses)
  integration!: Relation<Integration>;

  @ManyToOne(() => User, (user) => user.analyses, {
    nullable: true,
    onDelete: "SET NULL",
  })
  created_by!: Relation<User>;

  // ===== ANALYSIS SCHEDULING FIELDS =====
  // Added to support recurring analysis execution
  // Simplified from original complex scheduling system to improve maintainability

  /**
   * Defines how often this analysis should run
   * - 'once': Run immediately when created (default behavior)
   * - 'daily': Run every day at the specified time
   * - 'weekly': Run every week at the specified time
   */
  @ApiProperty({
    description: "Schedule frequency for recurring analysis",
    enum: ["once", "daily", "weekly"],
    default: "once",
    example: "daily",
  })
  @Expose()
  @Column({
    type: "enum",
    enum: ["once", "daily", "weekly"],
    default: "once",
    nullable: true,
  })
  schedule_type?: "once" | "daily" | "weekly";

  /**
   * When this analysis should next be executed
   * - For 'once': ignored (runs immediately)
   * - For 'daily'/'weekly': the specific date/time for first/next execution
   */
  @ApiProperty({
    description: "Next scheduled execution time",
    type: Date,
    example: "2024-01-15T10:00:00Z",
  })
  @Expose()
  @Column("timestamptz", { nullable: true })
  next_scheduled_run?: Date | undefined;

  /**
   * Whether this scheduled analysis is currently active
   * - true: Analysis will run according to schedule_type
   * - false: Analysis is paused/disabled
   */
  @ApiProperty({
    description: "Whether the scheduled analysis is active",
    default: true,
    example: true,
  })
  @Expose()
  @Column({ default: true })
  is_active!: boolean;

  /**
   * When this analysis was last executed by the scheduler
   * Used to calculate the next execution time for recurring schedules
   * - null: Analysis has never been executed
   * - Date: Last execution timestamp
   */
  @ApiProperty({
    description: "Last scheduled execution time",
    type: Date,
    example: "2024-01-15T10:00:00Z",
  })
  @Expose()
  @Column("timestamptz", { nullable: true })
  last_scheduled_run?: Date | undefined;
}
