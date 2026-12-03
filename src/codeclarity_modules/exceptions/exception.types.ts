import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Transform, Type } from "class-transformer";
import {
  IsDate,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinDate,
  Validate,
  ValidateIf,
  type ValidationArguments,
  ValidatorConstraint,
  type ValidatorConstraintInterface,
} from "class-validator";

import { Trim } from "src/codeclarity_modules/updates/trim";

// The frontend copies these enums in frontend/src/codeclarity_components/exceptions/exception.entity.ts.
// The umbrella type-sync check (scripts/type-sync) fails CI when a copy lacks a value.

/** Why a vulnerability needs no remediation (see "Exception" in GLOSSARY.md). */
export enum ExceptionKind {
  NotAffected = "not_affected",
  FalsePositive = "false_positive",
  AcceptedRisk = "accepted_risk",
}

/** The five VEX justifications of a not-affected exception. */
export enum ExceptionJustification {
  ComponentNotPresent = "component_not_present",
  VulnerableCodeNotPresent = "vulnerable_code_not_present",
  VulnerableCodeNotInExecutePath = "vulnerable_code_not_in_execute_path",
  VulnerableCodeCannotBeControlledByAdversary = "vulnerable_code_cannot_be_controlled_by_adversary",
  InlineMitigationsAlreadyExist = "inline_mitigations_already_exist",
}

/** Why an exception stopped applying. */
export enum ExceptionEndReason {
  Revoked = "revoked",
  Expired = "expired",
}

/** Which exceptions the list shows: those still applying, those revoked or expired, or both. */
export enum ExceptionState {
  Active = "active",
  Ended = "ended",
  All = "all",
}

const STATEMENT_MAX = 2000;

/** How far ahead an accepted risk may expire. */
export const ACCEPTED_RISK_MAX_DAYS = 365;
const DAY_MS = 24 * 60 * 60 * 1000;

@ValidatorConstraint({ name: "versionNeedsPackage" })
class VersionNeedsPackage implements ValidatorConstraintInterface {
  validate(_value: unknown, args: ValidationArguments): boolean {
    return !!(args.object as CreateExceptionBody).package;
  }

  defaultMessage(): string {
    return "version is only allowed with a package";
  }
}

@ValidatorConstraint({ name: "justificationOnlyWhenNotAffected" })
class JustificationOnlyWhenNotAffected implements ValidatorConstraintInterface {
  validate(_value: unknown, args: ValidationArguments): boolean {
    return (
      (args.object as CreateExceptionBody).kind === ExceptionKind.NotAffected
    );
  }

  defaultMessage(): string {
    return "justification is only allowed for not_affected";
  }
}

@ValidatorConstraint({ name: "acceptedRiskExpiry" })
class AcceptedRiskExpiry implements ValidatorConstraintInterface {
  validate(value: unknown, args: ValidationArguments): boolean {
    if (
      (args.object as CreateExceptionBody).kind !== ExceptionKind.AcceptedRisk
    )
      return true;
    return (
      value instanceof Date &&
      value.getTime() <= Date.now() + ACCEPTED_RISK_MAX_DAYS * DAY_MS
    );
  }

  defaultMessage(): string {
    return `an accepted risk needs an expiry at most ${ACCEPTED_RISK_MAX_DAYS} days ahead`;
  }
}

const toInt = ({ value }: { value: string }): number => parseInt(value, 10);

// A repeated or comma separated query parameter as a list of values; unset stays unset.
const toList = ({ value }: { value: unknown }): string[] | undefined =>
  value === undefined || value === null
    ? undefined
    : (Array.isArray(value) ? value : [value])
        .flatMap((item) => String(item).split(","))
        .map((item) => item.trim())
        .filter((item) => item !== "");

/** An exception to record in one project or in every project of the organization. */
export class CreateExceptionBody {
  /** The project it applies to; null applies it to every project (ADMIN and above) */
  @ApiProperty({ nullable: true, type: String })
  @ValidateIf((body: CreateExceptionBody) => body.project_id !== null)
  @IsUUID()
  project_id!: string | null;

  /** Any id of the vulnerability; its aliases match too */
  @ApiProperty()
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  vulnerability_id!: string;

  /** Only instances of this package; every package when absent */
  @ApiPropertyOptional({ nullable: true, type: String })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  package?: string | null;

  /** Only instances of this ecosystem; absent or null matches instances with none too */
  @ApiPropertyOptional({ nullable: true, type: String })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  ecosystem?: string | null;

  /** Only this installed version of the package */
  @ApiPropertyOptional({ nullable: true, type: String })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  @Validate(VersionNeedsPackage)
  version?: string | null;

  /** Accepted risk needs ADMIN or above */
  @ApiProperty({ enum: ExceptionKind })
  @IsEnum(ExceptionKind)
  kind!: ExceptionKind;

  /** Required for not affected, refused for the other kinds */
  @ApiPropertyOptional({ enum: ExceptionJustification, nullable: true })
  @ValidateIf(
    (body: CreateExceptionBody) =>
      body.kind === ExceptionKind.NotAffected ||
      (body.justification !== undefined && body.justification !== null),
  )
  @IsEnum(ExceptionJustification)
  @Validate(JustificationOnlyWhenNotAffected)
  justification?: ExceptionJustification | null;

  /** Why the vulnerability needs no remediation */
  @ApiProperty()
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(STATEMENT_MAX)
  statement!: string;

  /** Where the decision is followed, such as an issue */
  @ApiPropertyOptional({ nullable: true, type: String })
  @IsOptional()
  @IsUrl({ protocols: ["http", "https"], require_protocol: true })
  @MaxLength(2000)
  external_url?: string | null;

  /** When it stops applying; never when absent. Required for accepted risk, at most 365 days ahead */
  @ApiPropertyOptional({ nullable: true, type: Date })
  @ValidateIf(
    (body: CreateExceptionBody) =>
      body.kind === ExceptionKind.AcceptedRisk ||
      (body.expires_on !== undefined && body.expires_on !== null),
  )
  @Type(() => Date)
  @IsDate()
  @MinDate(() => new Date(), { message: "expires_on must be in the future" })
  @Validate(AcceptedRiskExpiry)
  expires_on?: Date | null;
}

/** What an edit may change; kind, scope and vulnerability are fixed. Absent fields stay as they are. */
export class EditExceptionBody {
  @ApiPropertyOptional()
  @IsOptional()
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(STATEMENT_MAX)
  statement?: string;

  /** Null removes the link */
  @ApiPropertyOptional({ nullable: true, type: String })
  @IsOptional()
  @IsUrl({ protocols: ["http", "https"], require_protocol: true })
  @MaxLength(2000)
  external_url?: string | null;

  /** Null removes the expiry, which an accepted risk refuses */
  @ApiPropertyOptional({ nullable: true, type: Date })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  expires_on?: Date | null;
}

export class ExceptionsQuery {
  @IsOptional()
  @Transform(toInt, { toClassOnly: true })
  @IsInt()
  @Min(0)
  page = 0;

  @IsOptional()
  @Transform(toInt, { toClassOnly: true })
  @IsInt()
  @Min(1)
  @Max(100)
  entries_per_page = 20;

  @IsOptional()
  @IsEnum(ExceptionState)
  state: ExceptionState = ExceptionState.Active;

  /** Exception kinds */
  @IsOptional()
  @Transform(toList, { toClassOnly: true })
  @IsEnum(ExceptionKind, { each: true })
  kind?: ExceptionKind[];

  /** Project ids; exceptions of every project apply to each of them too */
  @IsOptional()
  @Transform(toList, { toClassOnly: true })
  @IsUUID("all", { each: true })
  project?: string[];

  /** Only exceptions that expire within this many days */
  @IsOptional()
  @Transform(toInt, { toClassOnly: true })
  @IsInt()
  @Min(1)
  @Max(ACCEPTED_RISK_MAX_DAYS)
  expiring_within_days?: number;

  /** Part of the vulnerability id, in any case */
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(200)
  vulnerability_id?: string;

  /** Part of the package name, in any case */
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(200)
  package?: string;
}

/** One exception of the organization. */
export class ExceptionView {
  @ApiProperty()
  id!: string;

  /** Null applies it to every project of the organization */
  @ApiProperty({ nullable: true, type: String })
  project_id!: string | null;

  @ApiProperty({ nullable: true, type: String })
  project_name!: string | null;

  @ApiProperty()
  vulnerability_id!: string;

  @ApiProperty({ nullable: true, type: String })
  package!: string | null;

  @ApiProperty({ nullable: true, type: String })
  ecosystem!: string | null;

  @ApiProperty({ nullable: true, type: String })
  version!: string | null;

  @ApiProperty({ enum: ExceptionKind })
  kind!: ExceptionKind;

  @ApiProperty({ enum: ExceptionJustification, nullable: true })
  justification!: ExceptionJustification | null;

  @ApiProperty()
  statement!: string;

  @ApiProperty({ nullable: true, type: String })
  external_url!: string | null;

  /** ISO timestamp; null when it never expires */
  @ApiProperty({ nullable: true, type: String })
  expires_on!: string | null;

  /** Null once the author's account is deleted */
  @ApiProperty({ nullable: true, type: String })
  created_by_name!: string | null;

  @ApiProperty()
  created_on!: string;

  @ApiProperty()
  updated_on!: string;

  @ApiProperty({ nullable: true, type: String })
  ended_on!: string | null;

  @ApiProperty({ enum: ExceptionEndReason, nullable: true })
  end_reason!: ExceptionEndReason | null;

  /** Instances of current analyses it covers, counted even once it has ended */
  @ApiProperty()
  matched_instance_count!: number;

  /** Who revoked it; null while active, once expired, or once that account is deleted */
  @ApiProperty({ nullable: true, type: String })
  ended_by_name!: string | null;
}

/** The exception that excepts an instance, as vulnerability lists attach it. */
export interface InstanceException {
  id: string;
  kind: ExceptionKind;
  justification: ExceptionJustification | null;
  statement: string;
  external_url: string | null;
  /** ISO timestamp; null when it never expires */
  expires_on: string | null;
  /** Null once the author's account is deleted */
  created_by_name: string | null;
  created_on: string;
}
