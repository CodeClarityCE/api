import {
  Check,
  Column,
  Entity,
  Index,
  ManyToOne,
  PrimaryGeneratedColumn,
  Relation,
} from "typeorm";

import type { Organization } from "../../base_modules/organizations/organization.entity";
import type { Project } from "../../base_modules/projects/project.entity";
import type { User } from "../../base_modules/users/users.entity";

import { HoldBoundKind, UpdateEcosystem } from "./updates.types";

/**
 * A decision not to take an update of a package or update group (ADR 0026), in one
 * project or, with no project, in every project of the organization.
 */
@Entity()
@Index(["organization"])
// A hold names exactly one of a package (with its ecosystem) or an update group.
@Check(
  "CHK_update_hold_target",
  `("package_name" IS NOT NULL AND "ecosystem" IS NOT NULL) <> ("updateGroupId" IS NOT NULL)`,
)
// Only a date bound has a date.
@Check(
  "CHK_update_hold_bound_date",
  `("bound_kind" = 'date') = ("bound_date" IS NOT NULL)`,
)
export class UpdateHold {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @ManyToOne("Organization", { nullable: false, onDelete: "CASCADE" })
  organization!: Relation<Organization>;

  // Null holds the update in every project of the organization.
  @ManyToOne("Project", { nullable: true, onDelete: "CASCADE" })
  project?: Relation<Project> | null;

  @Column({ type: "varchar", length: 200, nullable: true })
  package_name!: string | null;

  @Column({ type: "varchar", length: 20, nullable: true })
  ecosystem!: UpdateEcosystem | null;

  // The held update group; its table and foreign key come with update groups.
  @Column({ type: "uuid", name: "updateGroupId", nullable: true })
  update_group_id!: string | null;

  @Column({ type: "varchar", length: 100 })
  held_version!: string;

  @Column({ type: "varchar", length: 10 })
  bound_kind!: HoldBoundKind;

  @Column({ type: "timestamptz", nullable: true })
  bound_date!: Date | null;

  @Column("text")
  reason!: string;

  @Column({ type: "text", nullable: true })
  external_url!: string | null;

  // Null once the author's account is deleted.
  @ManyToOne("User", { nullable: true, onDelete: "SET NULL" })
  created_by?: Relation<User> | null;

  @Column("timestamptz")
  created_on!: Date;
}
