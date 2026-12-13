import { MigrationInterface, QueryRunner } from "typeorm";

// When a person asked to skip a hypothesis, and who; the AI scan service reads it between passes.
export class AddAiScanHypothesisSkip1797033600900 implements MigrationInterface {
  name = "AddAiScanHypothesisSkip1797033600900";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "ai_scan_hypothesis" ADD "skipped_on" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan_hypothesis" ADD "skippedById" uuid`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan_hypothesis" ADD CONSTRAINT "FK_d3f3979b12808769faa9ea63528" FOREIGN KEY ("skippedById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "ai_scan_hypothesis" DROP CONSTRAINT "FK_d3f3979b12808769faa9ea63528"`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan_hypothesis" DROP COLUMN "skippedById"`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan_hypothesis" DROP COLUMN "skipped_on"`,
    );
  }
}
