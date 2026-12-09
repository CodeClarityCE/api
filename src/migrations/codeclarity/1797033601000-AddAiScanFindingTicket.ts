import { MigrationInterface, QueryRunner } from "typeorm";

// Tickets made from AI scan findings, and the ticket each finding is tracked by.
export class AddAiScanFindingTicket1797033601000 implements MigrationInterface {
  name = "AddAiScanFindingTicket1797033601000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE "ticket_type_enum" ADD VALUE IF NOT EXISTS 'AI_FINDING'`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan_finding" ADD "ticketId" uuid`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan_finding" ADD CONSTRAINT "FK_5f045cf34345ba340c6cec365f9" FOREIGN KEY ("ticketId") REFERENCES "ticket"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "ai_scan_finding" DROP CONSTRAINT "FK_5f045cf34345ba340c6cec365f9"`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan_finding" DROP COLUMN "ticketId"`,
    );
    // Postgres cannot drop an enum value; an unused extra value is harmless.
  }
}
