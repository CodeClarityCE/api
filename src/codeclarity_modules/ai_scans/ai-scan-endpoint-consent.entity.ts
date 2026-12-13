import {
  Column,
  Entity,
  Index,
  ManyToOne,
  PrimaryGeneratedColumn,
  Relation,
} from "typeorm";

import type { User } from "../../base_modules/users/users.entity";

import type { AiScanEndpoint } from "./ai-scan-endpoint.entity";

/** One ADMIN's consent to send code to a hosted endpoint; rows are kept as history. */
@Entity()
@Index(["endpoint", "given_on"])
export class AiScanEndpointConsent {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @ManyToOne("AiScanEndpoint", { nullable: false, onDelete: "CASCADE" })
  endpoint!: Relation<AiScanEndpoint>;

  @ManyToOne("User", { nullable: true, onDelete: "SET NULL" })
  given_by?: Relation<User> | null;

  @Column("timestamptz")
  given_on!: Date;

  // Where the code goes, as consented to.
  @Column({ type: "varchar", length: 20 })
  provider!: string;

  @Column({ type: "varchar", length: 200 })
  model!: string;

  @Column({ type: "varchar", length: 500 })
  base_url!: string;

  // The consent text shown: its version and the SHA-256 of its template.
  @Column({ type: "integer" })
  text_version!: number;

  @Column({ type: "varchar", length: 64 })
  text_hash!: string;

  @Column({ type: "timestamptz", nullable: true })
  withdrawn_on!: Date | null;

  @ManyToOne("User", { nullable: true, onDelete: "SET NULL" })
  withdrawn_by?: Relation<User> | null;
}
