import { ApiProperty } from "@nestjs/swagger";
import { Expose } from "class-transformer";
import {
  Column,
  Entity,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  Relation,
} from "typeorm";

import { type Analysis, StageBase } from "../analyses/analysis.entity";
import type { Organization } from "../organizations/organization.entity";
import type { AnalyzerAvailability } from "../plugin-availability/plugin-availability.types";
import type { User } from "../users/users.entity";

@Entity()
export class Analyzer {
  @PrimaryGeneratedColumn("uuid")
  @ApiProperty()
  @Expose()
  id!: string;

  @Column({
    length: 25,
  })
  @ApiProperty()
  @Expose()
  name!: string;

  @Column()
  @ApiProperty({
    description:
      "Whether every organization can use this analyzer; none can change it",
  })
  @Expose()
  global!: boolean;

  @Column("text")
  @ApiProperty()
  @Expose()
  description!: string;

  @Column("timestamptz")
  @ApiProperty()
  @Expose()
  created_on!: Date;

  @Column("jsonb")
  @ApiProperty()
  @Expose()
  steps!: StageBase[][];

  @Column({
    type: "varchar",
    array: true,
    default: ["javascript"],
    nullable: false,
  })
  @ApiProperty({
    description: "List of programming languages supported by this analyzer",
    example: ["javascript", "php"],
    type: [String],
  })
  @Expose()
  supported_languages!: string[];

  @Column({
    type: "jsonb",
    nullable: true,
  })
  @ApiProperty({
    description: "Language-specific configuration for analysis plugins",
    example: {
      javascript: { plugins: ["js-sbom", "vuln-finder"] },
      php: { plugins: ["php-sbom", "vuln-finder"] },
    },
    required: false,
  })
  @Expose()
  language_config?: {
    javascript?: { plugins: string[] };
    php?: { plugins: string[] };
    [key: string]: { plugins: string[] } | undefined;
  };

  @Column({
    length: 50,
    default: "js",
    nullable: false,
  })
  @ApiProperty({
    description: "Logo identifier for the analyzer (js, php, multi, etc.)",
    example: "multi",
    default: "js",
  })
  @Expose()
  logo!: string;

  // Set when read through the service, never stored
  @ApiProperty({
    description: "Whether the analyzer can run on this instance, and why not",
    example: {
      state: "off",
      components: ["CodeQL"],
      message: "Needs CodeQL, which is off on this instance.",
    },
    required: false,
  })
  @Expose()
  availability?: AnalyzerAvailability;

  // Foreign keys
  @OneToMany("Analysis", "analyzer")
  analyses!: Relation<Analysis[]>;

  @ManyToOne("Organization", "analyzers")
  organization!: Relation<Organization>;

  @ManyToOne("User", "analyzers_created", { onDelete: "SET NULL" })
  created_by!: Relation<User>;
}
