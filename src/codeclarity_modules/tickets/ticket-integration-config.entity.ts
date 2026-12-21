import { ApiProperty } from "@nestjs/swagger";
import { Expose } from "class-transformer";
import {
  Column,
  Entity,
  ManyToOne,
  PrimaryGeneratedColumn,
  Relation,
  Unique,
} from "typeorm";

import type { Organization } from "../../base_modules/organizations/organization.entity";
import type { EncryptedSecret } from "../../base_modules/secrets/secrets-cipher";

import { ExternalTicketProvider } from "./ticket-external-link.entity";

export enum ClickUpAuthMethod {
  API_KEY = "API_KEY",
  OAUTH = "OAUTH",
}

export interface ClickUpConfig {
  auth_method: ClickUpAuthMethod;
  api_key?: string | undefined;
  access_token?: string | undefined;
  refresh_token?: string | undefined;
  token_expiry?: Date | undefined;
  workspace_id?: string | undefined;
  space_id?: string | undefined;
  folder_id?: string | undefined;
  list_id?: string | undefined;
  auto_sync_on_create?: boolean | undefined;
  sync_status_changes?: boolean | undefined;
  priority_mapping?: Record<string, number> | undefined;
}

export interface JiraConfig {
  domain: string;
  email: string;
  api_token: string;
  project_key: string;
  issue_type_id: string;
  auto_sync_on_create?: boolean;
  sync_status_changes?: boolean;
  priority_mapping?: Record<string, string>;
}

export interface LinearConfig {
  api_key: string;
  team_id: string;
  project_id?: string;
  auto_sync_on_create?: boolean;
  sync_status_changes?: boolean;
  priority_mapping?: Record<string, number>;
}

export type IntegrationConfig = ClickUpConfig | JiraConfig | LinearConfig;

// The config fields of any provider that are stored encrypted.
export const CREDENTIAL_FIELDS = [
  "api_key",
  "access_token",
  "refresh_token",
  "api_token",
] as const;
export type CredentialField = (typeof CREDENTIAL_FIELDS)[number];

@Entity()
@Unique(["organization", "provider"])
export class TicketIntegrationConfig {
  @ApiProperty()
  @Expose()
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @ApiProperty({ enum: ExternalTicketProvider })
  @Expose()
  @Column({
    type: "enum",
    enum: ExternalTicketProvider,
  })
  provider!: ExternalTicketProvider;

  @ApiProperty()
  @Expose()
  @Column({ default: true })
  enabled!: boolean;

  /** The provider's settings, without its credentials. */
  @Column("jsonb")
  settings!: Record<string, unknown>;

  /** The provider's credentials, each sealed for this row and its field. */
  @Column("jsonb")
  secrets!: Partial<Record<CredentialField, EncryptedSecret>>;

  @ApiProperty()
  @Expose()
  @Column("timestamptz")
  created_on!: Date;

  @ApiProperty()
  @Expose()
  @Column("timestamptz", { nullable: true })
  updated_on?: Date;

  // Foreign keys
  @ManyToOne("Organization", { onDelete: "CASCADE" })
  organization!: Relation<Organization>;
}

export interface TicketIntegrationConfigFrontend {
  id: string;
  provider: ExternalTicketProvider;
  enabled: boolean;
  created_on: Date;
  updated_on?: Date;
  // Note: config is excluded for security (contains API keys)
  has_config: boolean;
}
