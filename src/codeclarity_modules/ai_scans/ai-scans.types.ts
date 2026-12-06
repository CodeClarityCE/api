import { ApiProperty } from "@nestjs/swagger";
import { IsIn, IsOptional, IsUUID } from "class-validator";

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

// Unattended scans arrive in a later build.
const STARTABLE_MODES: readonly AiScanMode[] = [AiScanMode.COMPANION];

export enum AiScanSliceKind {
  EDGE = "edge",
  HANDLER = "handler",
}

export enum AiScanCheckpointStatus {
  WAITING = "waiting",
  ANSWERED = "answered",
}

export class AiScanCreateBody {
  @ApiProperty({ enum: STARTABLE_MODES, example: AiScanMode.COMPANION })
  @IsIn(STARTABLE_MODES)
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
