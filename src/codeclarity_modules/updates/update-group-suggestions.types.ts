import { ApiProperty } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import { IsString, Matches, MaxLength } from "class-validator";

/** What the packages of a suggested update group share. */
export enum UpdateGroupSuggestionSource {
  /** An npm scope, such as "@babel" */
  Scope = "scope",
  /** A source repository URL from the knowledge data */
  Repository = "repository",
}

/** A candidate update group an admin may accept, edit or dismiss. */
export class UpdateGroupSuggestion {
  /** "scope:<scope>" or "repository:<url>"; dismissals are recorded by it */
  @ApiProperty({ example: "scope:@babel" })
  key!: string;

  @ApiProperty({ enum: UpdateGroupSuggestionSource })
  source!: UpdateGroupSuggestionSource;

  /** A proposed group name: the scope, or the repository's name */
  @ApiProperty()
  name!: string;

  /** Proposed patterns: the scope's wildcard, else the package names */
  @ApiProperty({ type: [String] })
  patterns!: string[];

  /** The declared packages the suggestion groups, by name */
  @ApiProperty({ type: [String] })
  packages!: string[];
}

/** The suggestion to stop suggesting. */
export class DismissUpdateGroupSuggestionBody {
  @ApiProperty({ example: "scope:@babel" })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim() : value,
  )
  @IsString()
  @MaxLength(300)
  @Matches(/^(scope|repository):\S+$/, {
    message: "key is a suggestion key, such as scope:@babel",
  })
  key!: string;
}
