import { ApiProperty } from "@nestjs/swagger";
import { Expose } from "class-transformer";
import {
  Column,
  Entity,
  ManyToMany,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  Relation,
} from "typeorm";

import type { Analysis } from "../analyses/analysis.entity";
import type { File } from "../file/file.entity";
import type { Integration } from "../integrations/integrations.entity";
import type { Organization } from "../organizations/organization.entity";
import type { User } from "../users/users.entity";

export enum IntegrationType {
  VCS = "VCS",
}

export enum IntegrationProvider {
  GITHUB = "GITHUB",
  GITLAB = "GITLAB",
  FILE = "FILE",
}

@Entity()
export class Project {
  @PrimaryGeneratedColumn("uuid")
  @ApiProperty()
  @Expose()
  id!: string;

  @Column("timestamptz")
  @ApiProperty()
  @Expose()
  added_on!: Date;

  @Column({
    length: 255,
    nullable: true,
  })
  service_domain!: string;

  @Column()
  integration_type!: IntegrationType;

  @Column()
  integration_provider!: IntegrationProvider;

  @Column()
  invalid!: boolean;

  @Column("timestamptz", { nullable: true })
  expiry_date?: Date;

  @Column()
  downloaded!: boolean;

  @Column()
  @ApiProperty()
  @Expose()
  default_branch!: string;

  @Column()
  @ApiProperty()
  @Expose()
  url!: string;

  @Column()
  @ApiProperty()
  @Expose()
  name!: string;

  @Column()
  @ApiProperty()
  @Expose()
  description!: string;

  @Column()
  @ApiProperty()
  @Expose()
  type!: IntegrationProvider;

  /** Days a version must have been published before an update to it is eligible; null uses the organization's */
  @ApiProperty({ nullable: true, type: Number })
  @Expose()
  @Column({ type: "integer", nullable: true })
  minimum_release_age_days!: number | null;

  /** Whether AI scans of this project may run on hosted endpoints; set by an ADMIN */
  @ApiProperty()
  @Expose()
  @Column({ type: "boolean", default: true })
  allow_hosted_ai_scans!: boolean;

  // Foreign keys
  @ManyToMany("Organization", "projects")
  @ApiProperty()
  @Expose()
  organizations!: Relation<Organization[]>;

  @ApiProperty()
  @Expose()
  @OneToMany("Analysis", "project")
  analyses!: Relation<Analysis[]>;

  @ManyToOne("Integration", "projects")
  @ApiProperty()
  @Expose()
  integration!: Relation<Integration>;

  @ApiProperty()
  @Expose()
  @OneToMany("File", "project")
  files!: Relation<File[]>;

  @ManyToOne("User", "projects_imported", { onDelete: "SET NULL" })
  @ApiProperty()
  @Expose()
  added_by!: Relation<User>;

  @OneToMany("Ticket", "project")
  tickets!: Relation<unknown[]>;
}
