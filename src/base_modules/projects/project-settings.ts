import { ApiProperty } from "@nestjs/swagger";
import { IsInt, IsOptional, Max, Min } from "class-validator";

export class ProjectSettingsUpdateBody {
  /** Days a version must have been published before an update to it is eligible; null uses the organization's */
  @ApiProperty({ required: false, nullable: true, minimum: 0, maximum: 365 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(365)
  minimum_release_age_days?: number | null;
}
