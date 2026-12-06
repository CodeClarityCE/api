import { ApiProperty } from "@nestjs/swagger";
import {
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  Max,
  MaxLength,
  Min,
} from "class-validator";

export enum AiScanEndpointKind {
  OLLAMA = "ollama",
}

// unchecked until the first preflight; failing keeps the error in status_error.
export enum AiScanEndpointStatus {
  UNCHECKED = "unchecked",
  OK = "ok",
  FAILING = "failing",
}

/** The smallest context an endpoint must serve for scans. */
export const MIN_CONTEXT_LENGTH = 131072;

/** Only Ollama with Qwen4-35B-A3B has measurements behind it. */
export function isMeasured(kind: AiScanEndpointKind, model: string): boolean {
  return (
    kind === AiScanEndpointKind.OLLAMA &&
    model.toLowerCase().includes("qwen4-35b-a3b")
  );
}

const URL_OPTIONS = {
  protocols: ["http", "https"],
  require_protocol: true,
  require_tld: false,
};

export class AiScanEndpointCreateBody {
  @ApiProperty({ example: "Lab Ollama" })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiProperty({ enum: AiScanEndpointKind })
  @IsEnum(AiScanEndpointKind)
  kind!: AiScanEndpointKind;

  @ApiProperty({
    example: "qwen4-35b-a3b-scan:128k",
    description: "Model tag.",
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  model!: string;

  @ApiProperty({ example: "http://ollama.lan:11434" })
  @IsUrl(URL_OPTIONS)
  @MaxLength(500)
  base_url!: string;

  @ApiProperty({ required: false, default: MIN_CONTEXT_LENGTH })
  @IsOptional()
  @IsInt()
  @Min(MIN_CONTEXT_LENGTH)
  context_length?: number;

  @ApiProperty({ required: false, default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(16)
  max_concurrent_scans?: number;
}

export class AiScanEndpointUpdateBody {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;

  @ApiProperty({ required: false, enum: AiScanEndpointKind })
  @IsOptional()
  @IsEnum(AiScanEndpointKind)
  kind?: AiScanEndpointKind;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  model?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUrl(URL_OPTIONS)
  @MaxLength(500)
  base_url?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsInt()
  @Min(MIN_CONTEXT_LENGTH)
  context_length?: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(16)
  max_concurrent_scans?: number;
}

/** What a preflight found: ok, or the error that stops scans. */
export class AiScanEndpointPreflight {
  @ApiProperty()
  ok!: boolean;

  @ApiProperty({ nullable: true, type: String })
  error!: string | null;

  @ApiProperty({ nullable: true, type: String })
  version!: string | null;

  @ApiProperty({ nullable: true, type: Number })
  context_length!: number | null;
}

export class AiScanEndpointTestResult extends AiScanEndpointPreflight {
  @ApiProperty()
  checked_at!: Date;
}

/** An endpoint as the API lists it; fields beyond the first five depend on the role. */
export class AiScanEndpointView {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ enum: AiScanEndpointKind })
  kind!: AiScanEndpointKind;

  @ApiProperty()
  model!: string;

  @ApiProperty()
  measured!: boolean;

  @ApiProperty({
    required: false,
    enum: AiScanEndpointStatus,
    description: "MODERATOR and up.",
  })
  status?: AiScanEndpointStatus;

  @ApiProperty({ required: false, nullable: true, type: String })
  status_error?: string | null;

  @ApiProperty({ required: false, nullable: true, type: Date })
  checked_at?: Date | null;

  @ApiProperty({ required: false, description: "ADMIN and up." })
  base_url?: string;

  @ApiProperty({ required: false, nullable: true, type: Number })
  context_length?: number | null;

  @ApiProperty({ required: false })
  max_concurrent_scans?: number;

  @ApiProperty({ required: false })
  created_on?: Date;
}
