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
