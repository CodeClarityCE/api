import { ApiProperty } from "@nestjs/swagger";
import {
  IsEnum,
  IsInt,
  IsObject,
  IsOptional,
  IsUUID,
  Max,
  Min,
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
}

export class AiScanCheckpointAnswerBody {
  @ApiProperty({
    description:
      "The checkpoint decision: kind, the kind's fields, guidance and a suggested or typed mark per item.",
    example: { kind: "iteration", action: "stop", marks: { H1: "suggested" } },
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
