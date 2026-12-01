import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Transform, Type } from "class-transformer";
import {
  IsDate,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  MaxLength,
  ValidateIf,
} from "class-validator";

import { HoldBoundKind, UpdateEcosystem } from "./updates.types";

/** A hold to place on the update of a package. */
export class CreateUpdateHoldBody {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  package!: string;

  @ApiProperty({ enum: UpdateEcosystem })
  @IsEnum(UpdateEcosystem)
  ecosystem!: UpdateEcosystem;

  /** The one project to hold it in; every project of the organization when absent */
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  project_id?: string;

  /** The target version the hold is placed on */
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  held_version!: string;

  @ApiPropertyOptional({ enum: HoldBoundKind, default: HoldBoundKind.Version })
  @IsOptional()
  @IsEnum(HoldBoundKind)
  bound_kind: HoldBoundKind = HoldBoundKind.Version;

  /** Required for a date bound, ignored for the others */
  @ApiPropertyOptional({ type: Date })
  @ValidateIf(
    (body: CreateUpdateHoldBody) => body.bound_kind === HoldBoundKind.Date,
  )
  @Type(() => Date)
  @IsDate()
  bound_date?: Date;

  /** Why the update cannot be taken */
  @ApiProperty()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  reason!: string;

  /** Where the problem is followed, such as an issue */
  @ApiPropertyOptional()
  @IsOptional()
  @IsUrl({ protocols: ["http", "https"], require_protocol: true })
  @MaxLength(2000)
  external_url?: string;
}
