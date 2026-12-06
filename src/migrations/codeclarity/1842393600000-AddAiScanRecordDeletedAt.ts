import { MigrationInterface, QueryRunner } from "typeorm";

// When the AI scan service's reaper deleted a scan's record and source archive (#525).
export class AddAiScanRecordDeletedAt1842393600000 implements MigrationInterface {
  name = "AddAiScanRecordDeletedAt1842393600000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "ai_scan" ADD "record_deleted_at" TIMESTAMP WITH TIME ZONE`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "ai_scan" DROP COLUMN "record_deleted_at"`,
    );
  }
}
