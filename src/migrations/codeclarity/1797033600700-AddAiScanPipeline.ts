import { MigrationInterface, QueryRunner } from "typeorm";

// AI scan companion pipeline: the service's pipeline state, hypothesis details, and how
// long a person took over a checkpoint and how many explanations they opened.
export class AddAiScanPipeline1797033600700 implements MigrationInterface {
  name = "AddAiScanPipeline1797033600700";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "ai_scan" ADD "pipeline" jsonb`);
    await queryRunner.query(
      `ALTER TABLE "ai_scan_hypothesis" ADD "detail" jsonb`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan_checkpoint" ADD "decision_ms" integer`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan_checkpoint" ADD "why_count" integer`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "ai_scan_checkpoint" DROP COLUMN "why_count"`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan_checkpoint" DROP COLUMN "decision_ms"`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan_hypothesis" DROP COLUMN "detail"`,
    );
    await queryRunner.query(`ALTER TABLE "ai_scan" DROP COLUMN "pipeline"`);
  }
}
