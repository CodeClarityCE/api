import {
  Column,
  Entity,
  Index,
  ManyToOne,
  PrimaryGeneratedColumn,
  Relation,
} from "typeorm";

import type { Organization } from "../../base_modules/organizations/organization.entity";

import {
  AiScanEndpointKind,
  AiScanEndpointStatus,
  type PriceTable,
} from "./ai-scan-endpoint.types";

/** A model endpoint an organization's scans run on; removed rows stay for the scans that used them. */
@Entity()
@Index(["organization"])
export class AiScanEndpoint {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @ManyToOne("Organization", { nullable: false, onDelete: "CASCADE" })
  organization!: Relation<Organization>;

  @Column({ type: "varchar", length: 100 })
  name!: string;

  @Column({ type: "varchar", length: 20 })
  kind!: AiScanEndpointKind;

  @Column({ type: "varchar", length: 200 })
  model!: string;

  @Column({ type: "varchar", length: 500 })
  base_url!: string;

  // Ollama only.
  @Column({ type: "integer", nullable: true })
  context_length!: number | null;

  @Column({ type: "integer", default: 1 })
  max_concurrent_scans!: number;

  // Anthropic only: USD per million tokens, and the most one scan may cost.
  @Column({ type: "jsonb", nullable: true })
  price_table!: PriceTable | null;

  @Column({ type: "double precision", nullable: true })
  max_cost_per_scan_usd!: number | null;

  // Anthropic only: the API key sealed by SecretsCipher for "ai_scan_endpoint.key:<id>".
  @Column({ type: "text", nullable: true })
  key_ciphertext!: string | null;

  @Column({ type: "varchar", length: 32, nullable: true })
  key_nonce!: string | null;

  @Column({ type: "varchar", length: 32, nullable: true })
  key_id!: string | null;

  // The only part of the key the API ever shows.
  @Column({ type: "varchar", length: 4, nullable: true })
  key_last4!: string | null;

  @Column({
    type: "varchar",
    length: 20,
    default: AiScanEndpointStatus.UNCHECKED,
  })
  status!: AiScanEndpointStatus;

  // The last preflight's error, cut to 500 characters.
  @Column({ type: "varchar", length: 500, nullable: true })
  status_error!: string | null;

  @Column({ type: "timestamptz", nullable: true })
  checked_at!: Date | null;

  @Column({ type: "boolean", default: false })
  removed!: boolean;

  @Column("timestamptz")
  created_on!: Date;
}
