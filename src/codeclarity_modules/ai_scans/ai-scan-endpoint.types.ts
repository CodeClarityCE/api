import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from "class-validator";

export enum AiScanEndpointKind {
  OLLAMA = "ollama",
  ANTHROPIC = "anthropic",
}

/** Where Anthropic endpoints send requests unless the ADMIN gives another base URL. */
export const ANTHROPIC_BASE_URL = "https://api.anthropic.com";

/** The model a new Anthropic endpoint uses unless the ADMIN picks another. */
export const ANTHROPIC_DEFAULT_MODEL = "claude-opus-5-5";

/** An ADMIN's consent to send code to a hosted endpoint, given with the save that needs it. */
export class AiScanConsentBody {
  @ApiProperty({
    description:
      "The authorization checkbox; consent is refused unless it is ticked.",
  })
  @IsBoolean()
  authorized!: boolean;

  @ApiProperty({ description: "The version of the consent text shown." })
  @IsInt()
  text_version!: number;
}

// given: scans may start; withdrawn: disabled until consent is given again;
// needs_renewal: the text changed materially since; missing: never given.
export enum AiScanConsentState {
  GIVEN = "given",
  WITHDRAWN = "withdrawn",
  NEEDS_RENEWAL = "needs_renewal",
  MISSING = "missing",
}

/** One consent as the API shows it. */
export class AiScanConsentView {
  @ApiProperty()
  id!: string;

  @ApiProperty({ nullable: true, type: String, description: "Their name." })
  given_by!: string | null;

  @ApiProperty()
  given_on!: Date;

  @ApiProperty()
  provider!: string;

  @ApiProperty()
  model!: string;

  @ApiProperty()
  base_url!: string;

  @ApiProperty()
  text_version!: number;

  @ApiProperty()
  text_hash!: string;

  @ApiProperty({ nullable: true, type: Date })
  withdrawn_on!: Date | null;

  @ApiProperty({ nullable: true, type: String })
  withdrawn_by!: string | null;
}

/** USD per million tokens; cache_write is the 1-hour cache write price. */
export class PriceTable {
  @ApiProperty({ example: 4 })
  @IsNumber()
  @Min(0)
  @Max(10000)
  input!: number;

  @ApiProperty({ example: 20 })
  @IsNumber()
  @Min(0)
  @Max(10000)
  output!: number;

  @ApiProperty({ example: 8, description: "1-hour prompt cache writes." })
  @IsNumber()
  @Min(0)
  @Max(10000)
  cache_write!: number;

  @ApiProperty({ example: 0.2 })
  @IsNumber()
  @Min(0)
  @Max(10000)
  cache_read!: number;
}

/**
 * Prices shipped with this release for known models, in USD per million tokens (Anthropic's list
 * prices; 1-hour cache writes are twice the input price). ADMINs check them against their contract.
 */
export const ANTHROPIC_PRICES: Readonly<Record<string, PriceTable>> = {
  "claude-opus-5-5": { input: 4, output: 20, cache_write: 8, cache_read: 0.2 },
  "claude-opus-5": { input: 5, output: 25, cache_write: 10, cache_read: 0.5 },
  "claude-opus-4-8": { input: 5, output: 25, cache_write: 10, cache_read: 0.5 },
  "claude-sonnet-5-5": {
    input: 2,
    output: 10,
    cache_write: 4,
    cache_read: 0.1,
  },
  "claude-sonnet-5": { input: 2, output: 10, cache_write: 4, cache_read: 0.2 },
  "claude-fable-5-2": {
    input: 8,
    output: 40,
    cache_write: 16,
    cache_read: 0.2,
  },
};

/** Default concurrent scans per endpoint kind. */
export const DEFAULT_MAX_CONCURRENT_SCANS: Record<AiScanEndpointKind, number> =
  {
    [AiScanEndpointKind.OLLAMA]: 1,
    [AiScanEndpointKind.ANTHROPIC]: 4,
  };

/** True for a hosted endpoint, whose scans send code off the instance. */
export const isHosted = (o: { kind?: unknown } | null | undefined): boolean =>
  o?.kind === AiScanEndpointKind.ANTHROPIC;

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
    required: false,
    description: `Model tag; Anthropic defaults to ${ANTHROPIC_DEFAULT_MODEL}.`,
  })
  @ValidateIf(
    (o: AiScanEndpointCreateBody) => !isHosted(o) || o.model !== undefined,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  model?: string;

  @ApiProperty({
    example: "http://ollama.lan:11434",
    required: false,
    description: `Required for Ollama; Anthropic defaults to ${ANTHROPIC_BASE_URL}.`,
  })
  @ValidateIf(
    (o: AiScanEndpointCreateBody) => !isHosted(o) || o.base_url !== undefined,
  )
  @IsUrl(URL_OPTIONS)
  @MaxLength(500)
  base_url?: string;

  @ApiProperty({
    required: false,
    default: MIN_CONTEXT_LENGTH,
    description: "Ollama only.",
  })
  @IsOptional()
  @IsInt()
  @Min(MIN_CONTEXT_LENGTH)
  context_length?: number;

  @ApiProperty({
    required: false,
    description: "Default 1 for Ollama, 4 for Anthropic.",
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(16)
  max_concurrent_scans?: number;

  @ApiProperty({
    required: false,
    writeOnly: true,
    description: "Anthropic only, required: the API key. Never returned.",
  })
  @ValidateIf(
    (o: AiScanEndpointVerifyBody) => isHosted(o) && o.endpoint_id === undefined,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  api_key?: string;

  @ApiProperty({
    required: false,
    type: PriceTable,
    description:
      "Anthropic only; prefilled for known models, required for others.",
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => PriceTable)
  price_table?: PriceTable;

  @ApiProperty({
    required: false,
    description: "Anthropic only, required: the most one scan may cost.",
  })
  @ValidateIf((o: AiScanEndpointCreateBody) => isHosted(o))
  @IsNumber()
  @Min(0.01)
  @Max(100000)
  max_cost_per_scan_usd?: number;

  @ApiProperty({
    required: false,
    type: AiScanConsentBody,
    description:
      "Anthropic only: required when saving, and when kind, model or base URL changes.",
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => AiScanConsentBody)
  consent?: AiScanConsentBody;
}

/** Unsaved values to check; for a saved Anthropic endpoint, endpoint_id lends its stored key. */
export class AiScanEndpointVerifyBody extends AiScanEndpointCreateBody {
  @ApiProperty({
    required: false,
    description: "A saved endpoint whose key to use when api_key is left out.",
  })
  @IsOptional()
  @IsUUID()
  endpoint_id?: string;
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

  @ApiProperty({
    required: false,
    writeOnly: true,
    description:
      "Replaces the API key; running scans use it at their next request.",
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  api_key?: string;

  @ApiProperty({ required: false, type: PriceTable })
  @IsOptional()
  @ValidateNested()
  @Type(() => PriceTable)
  price_table?: PriceTable;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsNumber()
  @Min(0.01)
  @Max(100000)
  max_cost_per_scan_usd?: number;

  @ApiProperty({
    required: false,
    type: AiScanConsentBody,
    description:
      "Anthropic only: required when saving, and when kind, model or base URL changes.",
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => AiScanConsentBody)
  consent?: AiScanConsentBody;
}

/** The release-shipped prices that prefill the form. */
export class AnthropicPrices {
  @ApiProperty({ example: ANTHROPIC_DEFAULT_MODEL })
  default_model!: string;

  @ApiProperty({
    description: "USD per million tokens, by model id.",
    additionalProperties: { $ref: "#/components/schemas/PriceTable" },
  })
  models!: Record<string, PriceTable>;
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

  @ApiProperty({ required: false, description: "MODERATOR and up." })
  base_url?: string;

  // ADMIN and up from here, except the consent fields.
  @ApiProperty({ required: false, nullable: true, type: Number })
  context_length?: number | null;

  @ApiProperty({ required: false })
  max_concurrent_scans?: number;

  @ApiProperty({ required: false })
  created_on?: Date;

  @ApiProperty({
    required: false,
    nullable: true,
    type: String,
    description:
      "Anthropic: the key's last 4 characters, the only part ever shown.",
  })
  api_key_last4?: string | null;

  @ApiProperty({ required: false, nullable: true, type: PriceTable })
  price_table?: PriceTable | null;

  @ApiProperty({ required: false, nullable: true, type: Number })
  max_cost_per_scan_usd?: number | null;

  @ApiProperty({
    required: false,
    enum: AiScanConsentState,
    description: "Anthropic, MODERATOR and up: whether scans may start.",
  })
  consent_state?: AiScanConsentState;

  @ApiProperty({
    required: false,
    nullable: true,
    type: AiScanConsentView,
    description: "Anthropic, MODERATOR and up: the latest consent.",
  })
  consent?: AiScanConsentView | null;
}
