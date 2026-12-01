import {
  Column,
  Entity,
  Index,
  ManyToOne,
  PrimaryGeneratedColumn,
  Relation,
} from "typeorm";

import type { Organization } from "../../base_modules/organizations/organization.entity";
import type { User } from "../../base_modules/users/users.entity";

/** An update group suggestion an admin dismissed, so it is no longer offered to the organization. */
@Entity()
@Index(["organization", "suggestion_key"], { unique: true })
export class UpdateGroupSuggestionDismissal {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @ManyToOne("Organization", { nullable: false, onDelete: "CASCADE" })
  organization!: Relation<Organization>;

  // The scope or repository URL the suggestion came from, such as "scope:@babel".
  @Column({ type: "varchar", length: 300 })
  suggestion_key!: string;

  // Null once the admin's account is deleted.
  @ManyToOne("User", { nullable: true, onDelete: "SET NULL" })
  dismissed_by?: Relation<User> | null;

  @Column("timestamptz")
  dismissed_on!: Date;
}
