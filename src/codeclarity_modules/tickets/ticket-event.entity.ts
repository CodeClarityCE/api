import { ApiProperty } from "@nestjs/swagger";
import { Expose } from "class-transformer";
import {
  Column,
  Entity,
  ManyToOne,
  PrimaryGeneratedColumn,
  Relation,
} from "typeorm";

import type { User } from "../../base_modules/users/users.entity";

import type { Ticket } from "./ticket.entity";

// The frontend copies TicketEventType in frontend/src/codeclarity_components/tickets/tickets.entity.ts.
// The umbrella type-sync check (scripts/type-sync) fails CI when it lacks a value.
export enum TicketEventType {
  CREATED = "CREATED",
  STATUS_CHANGED = "STATUS_CHANGED",
  PRIORITY_CHANGED = "PRIORITY_CHANGED",
  ASSIGNED = "ASSIGNED",
  UNASSIGNED = "UNASSIGNED",
  SYNCED_EXTERNAL = "SYNCED_EXTERNAL",
  SYNCED_FROM_EXTERNAL = "SYNCED_FROM_EXTERNAL",
  UNLINKED_EXTERNAL = "UNLINKED_EXTERNAL",
  OCCURRENCE_ADDED = "OCCURRENCE_ADDED",
  OCCURRENCE_RESOLVED = "OCCURRENCE_RESOLVED",
  RESOLVED = "RESOLVED",
  REOPENED = "REOPENED",
  COMMENT_ADDED = "COMMENT_ADDED",
  DUE_DATE_CHANGED = "DUE_DATE_CHANGED",
  EXCEPTED = "EXCEPTED",
}

export interface TicketEventData {
  old_status?: string | undefined;
  new_status?: string | undefined;
  old_priority?: string | undefined;
  new_priority?: string | undefined;
  assigned_to_id?: string | undefined;
  assigned_to_name?: string | undefined;
  external_provider?: string | undefined;
  external_id?: string | undefined;
  external_url?: string | undefined;
  analysis_id?: string | undefined;
  vulnerability_id?: string | undefined;
  comment?: string | undefined;
  old_due_date?: string | undefined;
  new_due_date?: string | undefined;
  source?: "manual" | "automation" | "sync" | undefined;
  // The AI scan finding a ticket was made from.
  ai_scan_id?: string | undefined;
  ai_finding_key?: string | undefined;
  /** The exception that made an occurrence leave */
  exception_id?: string | undefined;
  /** The exceptions a ticket was resolved by */
  exception_ids?: string[] | undefined;
  /** The remediation a ticket was created from */
  remediation?:
    | {
        kind: string;
        workspace: string;
        package: string;
        target_version: string;
      }
    | undefined;
}

@Entity()
export class TicketEvent {
  @ApiProperty()
  @Expose()
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @ApiProperty({ enum: TicketEventType })
  @Expose()
  @Column({
    type: "enum",
    enum: TicketEventType,
  })
  event_type!: TicketEventType;

  @ApiProperty()
  @Expose()
  @Column("jsonb")
  event_data!: TicketEventData;

  @ApiProperty()
  @Expose()
  @Column("timestamptz")
  created_on!: Date;

  // Foreign keys
  @ManyToOne("Ticket", "events", { onDelete: "CASCADE" })
  ticket!: Relation<Ticket>;

  @ApiProperty()
  @Expose()
  @ManyToOne("User", { nullable: true, onDelete: "SET NULL" })
  performed_by?: Relation<User>;
}

export interface TicketEventFrontend {
  id: string;
  event_type: TicketEventType;
  event_data: TicketEventData;
  created_on: Date;
  performed_by_id: string | undefined;
  performed_by_name: string | undefined;
}
