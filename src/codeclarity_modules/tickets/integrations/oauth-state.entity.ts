import {
  Column,
  Entity,
  Index,
  ManyToOne,
  PrimaryGeneratedColumn,
  Relation,
} from "typeorm";

import type { Organization } from "../../../base_modules/organizations/organization.entity";
import type { User } from "../../../base_modules/users/users.entity";
import { ExternalTicketProvider } from "../ticket-external-link.entity";

/** One OAuth connection an admin started; only the hash of its state is stored. */
@Entity("oauth_state")
export class OAuthState {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  // SHA-256 of the state, in hex.
  @Column("char", { length: 64, unique: true })
  state_hash!: string;

  @Column({ type: "enum", enum: ExternalTicketProvider })
  provider!: ExternalTicketProvider;

  @ManyToOne("Organization", { onDelete: "CASCADE", nullable: false })
  organization!: Relation<Organization>;

  @Column("uuid")
  organizationId!: string;

  @ManyToOne("User", { onDelete: "CASCADE", nullable: false })
  user!: Relation<User>;

  @Index()
  @Column("uuid")
  userId!: string;

  @Column("timestamptz")
  created_on!: Date;

  @Column("timestamptz")
  expires_on!: Date;
}
