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
import type { Organization } from "../organizations/organization.entity";
import type { Project } from "../projects/project.entity";
import type { RepositoryCache } from "../projects/repositoryCache.entity";
import type { EncryptedSecret } from "../secrets/secrets-cipher";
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
export class Integration {
  @ApiProperty()
  @Expose()
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @ApiProperty()
  @Expose()
  @Column({
    length: 25,
  })
  integration_type!: IntegrationType;

  @ApiProperty()
  @Expose()
  @Column({
    length: 25,
  })
  integration_provider!: IntegrationProvider;

  /** The access token, sealed for this row and field. */
  @Column("jsonb")
  access_token_encrypted!: EncryptedSecret;

  @ApiProperty()
  @Expose()
  @Column({
    length: 100,
    nullable: true,
  })
  token_type?: string;

  /** The refresh token, sealed for this row and field. */
  @Column("jsonb", { nullable: true })
  refresh_token_encrypted?: EncryptedSecret | null;

  @ApiProperty()
  @Expose()
  @Column("timestamptz", { nullable: true })
  expiry_date?: Date;

  @ApiProperty()
  @Expose()
  @Column()
  invalid!: boolean;

  @ApiProperty()
  @Expose()
  @Column({
    length: 255,
  })
  service_domain!: string;

  @ApiProperty()
  @Expose()
  @Column("timestamptz")
  added_on!: Date;

  @Column("timestamptz", { nullable: true })
  last_repository_sync!: Date;

  // Foreign keys
  @ManyToMany("Organization", "integrations")
  organizations!: Relation<Organization[]>;

  @ManyToMany("User", "integrations")
  users!: Relation<User[]>;

  @ManyToOne("RepositoryCache", "integration")
  repository_cache!: Relation<RepositoryCache>;

  @OneToMany("Project", "integration")
  projects!: Relation<Project[]>;

  @OneToMany("Analysis", "integration")
  analyses!: Relation<Analysis[]>;

  @ManyToOne("User", "integrations_owned", { onDelete: "SET NULL" })
  owner!: Relation<User>;
}
