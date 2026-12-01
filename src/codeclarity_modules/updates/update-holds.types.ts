import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Transform, Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDate,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  MaxLength,
  Validate,
  ValidateIf,
  ValidateNested,
  type ValidationArguments,
  ValidatorConstraint,
  type ValidatorConstraintInterface,
} from "class-validator";

import { HoldBoundKind, UpdateEcosystem } from "./updates.types";

// A package hold names no group; a group hold names no package.
const forPackage = (body: CreateUpdateHoldBody): boolean =>
  body.update_group_id === undefined;
const forGroup = (body: CreateUpdateHoldBody): boolean =>
  body.update_group_id !== undefined || body.package === undefined;

@ValidatorConstraint({ name: "oneHoldTarget" })
class OneHoldTarget implements ValidatorConstraintInterface {
  validate(_value: unknown, args: ValidationArguments): boolean {
    return (args.object as CreateUpdateHoldBody).package === undefined;
  }

  defaultMessage(): string {
    return "a hold names either a package or an update group, not both";
  }
}

/** The held target of one member of a group hold. */
export class HeldMemberVersionBody {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  package!: string;

  @ApiProperty({ enum: UpdateEcosystem })
  @IsEnum(UpdateEcosystem)
  ecosystem!: UpdateEcosystem;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  version!: string;
}

/** A hold to place on the update of a package or of a whole update group. */
export class CreateUpdateHoldBody {
  /** The package to hold; absent for a group hold */
  @ApiPropertyOptional()
  @ValidateIf(forPackage)
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  package?: string;

  @ApiPropertyOptional({ enum: UpdateEcosystem })
  @ValidateIf(forPackage)
  @IsEnum(UpdateEcosystem)
  ecosystem?: UpdateEcosystem;

  /** The update group to hold; absent for a package hold */
  @ApiPropertyOptional()
  @ValidateIf(forGroup)
  @IsUUID()
  @Validate(OneHoldTarget)
  update_group_id?: string;

  /** A group hold's target version of each member of the held row */
  @ApiPropertyOptional({ type: [HeldMemberVersionBody] })
  @ValidateIf(forGroup)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => HeldMemberVersionBody)
  held_versions?: HeldMemberVersionBody[];

  /** The one project to hold it in; every project of the organization when absent */
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  project_id?: string;

  /** The target version a package hold is placed on */
  @ApiPropertyOptional()
  @ValidateIf(forPackage)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  held_version?: string;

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
