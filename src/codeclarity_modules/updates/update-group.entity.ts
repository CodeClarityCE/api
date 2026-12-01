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

/** Packages an organization updates together, by glob-style name patterns (see "Update group" in GLOSSARY.md). */
@Entity()
@Index(["organization", "name"], { unique: true })
export class UpdateGroup {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @ManyToOne("Organization", { nullable: false, onDelete: "CASCADE" })
  organization!: Relation<Organization>;

  @Column({ type: "varchar", length: 100 })
  name!: string;

  // Package name patterns, such as "eslint*" or "@typescript-eslint/*".
  @Column("text", { array: true })
  patterns!: string[];

  // Null once the author's account is deleted.
  @ManyToOne("User", { nullable: true, onDelete: "SET NULL" })
  created_by?: Relation<User> | null;

  @Column("timestamptz")
  created_on!: Date;

  @Column("timestamptz")
  updated_on!: Date;
}
