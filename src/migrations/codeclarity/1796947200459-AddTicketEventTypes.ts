import { MigrationInterface, QueryRunner } from "typeorm";

// Ticket event types the entity has but the database lacks: EXCEPTED, and SYNCED_FROM_EXTERNAL that inbound sync already writes.
export class AddTicketEventTypes1796947200459 implements MigrationInterface {
  name = "AddTicketEventTypes1796947200459";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE "ticket_event_event_type_enum" ADD VALUE IF NOT EXISTS 'SYNCED_FROM_EXTERNAL'`,
    );
    await queryRunner.query(
      `ALTER TYPE "ticket_event_event_type_enum" ADD VALUE IF NOT EXISTS 'EXCEPTED'`,
    );
  }

  public async down(): Promise<void> {
    // Postgres cannot drop an enum value; unused extra values are harmless.
  }
}
