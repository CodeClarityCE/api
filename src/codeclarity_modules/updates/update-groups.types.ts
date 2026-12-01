import { ApiProperty } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsNotEmpty,
  IsString,
  Matches,
  MaxLength,
} from "class-validator";

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === "string" ? value.trim() : value;

/** An update group to create, or what an edit saves. */
export class UpdateGroupBody {
  /** Unique in the organization */
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  /** Glob-style package name patterns: "*" matches any run of characters, "?" one */
  @ApiProperty({ type: [String], example: ["eslint*", "@typescript-eslint/*"] })
  @Transform(({ value }: { value: unknown }) =>
    Array.isArray(value)
      ? value.map((p: unknown) => (typeof p === "string" ? p.trim() : p))
      : value,
  )
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(200, { each: true })
  @Matches(/^[\w@/.*?-]+$/, {
    each: true,
    message: "patterns hold package name characters, * and ? only",
  })
  patterns!: string[];
}

/** An update group as the organization's admins see it. */
export class UpdateGroupView {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ type: [String] })
  patterns!: string[];

  /** Null once the author's account is deleted */
  @ApiProperty({ nullable: true, type: String })
  created_by_name!: string | null;

  @ApiProperty()
  created_on!: Date;

  @ApiProperty()
  updated_on!: Date;
}
