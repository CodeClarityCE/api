import {
  Column,
  Entity,
  ManyToOne,
  PrimaryGeneratedColumn,
  Relation,
} from "typeorm";

import type { User } from "../users/users.entity";

export enum EmailType {
  USERS_REGISTRATION_VERIFICATION = "USERS_REGISTRATION_VERIFICATION",
  ORGANIZATION_INVITE = "ORGANIZATION_INVITE",
  USERS_PASSWORD_RESET = "USERS_PASSWORD_RESET",
}

@Entity()
export class Email {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @Column({
    length: 250,
  })
  token_digest!: string;

  @Column()
  email_type!: EmailType;

  @Column({
    length: 250,
  })
  user_id_digest!: string;

  @Column("timestamptz", { nullable: true })
  ttl!: Date;

  @ManyToOne("User", "mails", { onDelete: "CASCADE" })
  user!: Relation<User>;
}
