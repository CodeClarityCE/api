import { ApiProperty } from "@nestjs/swagger";
import { Expose } from "class-transformer";
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from "class-validator";

/** Where a scan is in its life; the service moves it, the API only creates it queued. */
export enum AiScanStatus {
  QUEUED = "queued",
  RUNNING = "running",
  WAITING_FOR_USER = "waiting_for_user",
  FINISHED = "finished",
  STOPPED = "stopped",
  FAILED = "failed",
}

/** Advisory lock class, with hashtext(organization id), that serializes starts and the switch-off. */
export const AI_SCAN_START_LOCK = 520_001;

export enum AiScanMode {
  COMPANION = "companion",
  UNATTENDED = "unattended",
}

export enum AiScanSliceKind {
  EDGE = "edge",
  HANDLER = "handler",
}

export enum AiScanCheckpointStatus {
  WAITING = "waiting",
  ANSWERED = "answered",
  // Closed by the service when the scan ended before anyone answered.
  UNANSWERED = "unanswered",
}

export class AiScanCreateBody {
  @ApiProperty({
    enum: AiScanMode,
    example: AiScanMode.COMPANION,
    description:
      "companion waits at each checkpoint for an answer; unattended answers each one itself and applies no suggestions.",
  })
  @IsEnum(AiScanMode)
  mode!: AiScanMode;

  @ApiProperty({
    required: false,
    description:
      "The finished analysis whose checkout the scan reads; the latest by default.",
  })
  @IsOptional()
  @IsUUID()
  analysis_id?: string;

  @ApiProperty({ description: "The organization's endpoint the scan runs on." })
  @IsUUID()
  endpoint_id!: string;
}

/** The latest finished scan of the commit a new scan would read, for the start dialog's warning. */
export class AiScanEarlierRun {
  @ApiProperty()
  @Expose()
  scan_id!: string;

  @ApiProperty()
  @Expose()
  ended_on!: Date;

  @ApiProperty({ nullable: true })
  @Expose()
  endpoint_name!: string | null;
}

export class AiScanCheckpointAnswerBody {
  @ApiProperty({
    description:
      "The checkpoint decision: kind, the kind's fields, guidance and the required marks, suggested or typed: one per decided item id, per added entry (add:<i>) and per note (guidance:<i>).",
    example: {
      kind: "triage",
      exact: true,
      accept: ["H1"],
      marks: { H1: "suggested" },
    },
  })
  @IsObject()
  decision!: Record<string, unknown>;

  @ApiProperty({ description: "Milliseconds from showing the checkpoint." })
  @IsInt()
  @Min(0)
  @Max(2_147_483_647)
  decision_ms!: number;

  @ApiProperty({ description: "How many explanations were opened." })
  @IsInt()
  @Min(0)
  @Max(10_000)
  why_count!: number;
}

export class AiScanHypothesisSkipBody {
  @ApiProperty({
    description:
      "true skips it; false takes a skip back before it takes effect.",
  })
  @IsBoolean()
  skipped!: boolean;
}

/** A person's call on an AI scan finding; the frontend's ai-scan.entity.ts copies it. */
export enum AiScanFindingReviewState {
  UNREVIEWED = "unreviewed",
  CONFIRMED = "confirmed",
  FALSE_POSITIVE = "false_positive",
  ACCEPTED_RISK = "accepted_risk",
  FIXED = "fixed",
}

/** Where a hypothesis stands; the AI scan service writes these (its Hyp* constants). */
export enum AiScanHypothesisStatus {
  PROPOSED = "proposed",
  PICKED = "picked",
  NOT_PICKED = "not-picked",
  REJECTED = "rejected",
  ITERATING = "iterating",
  // Its passes ended.
  STOPPED = "stopped",
}

/**
 * What wrote a finding review: a person, carry-over from an earlier scan, expiry, a checkpoint,
 * or a later scan finding again what was marked fixed.
 */
export enum AiScanFindingReviewSource {
  USER = "user",
  CARRY_OVER = "carry_over",
  EXPIRY = "expiry",
  CHECKPOINT = "checkpoint",
  FOUND_AGAIN = "found_again",
}

export class AiScanFindingTicketBody {
  @ApiProperty({
    description:
      "The ticket description in Markdown, as the finding page's Copy as issue writes it.",
  })
  @IsString()
  @MinLength(1)
  @MaxLength(100000)
  description!: string;
}

export class AiScanFindingReviewBody {
  @ApiProperty({ enum: AiScanFindingReviewState })
  @IsEnum(AiScanFindingReviewState)
  state!: AiScanFindingReviewState;

  @ApiProperty({
    required: false,
    description:
      "The statement; required for false_positive and accepted_risk, optional for confirmed and fixed.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  note?: string;

  @ApiProperty({
    required: false,
    description: "When an accepted risk lapses back to unreviewed.",
  })
  @IsOptional()
  @IsDateString()
  expires_on?: string;
}
