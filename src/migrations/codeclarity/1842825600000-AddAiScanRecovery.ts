import { MigrationInterface, QueryRunner } from "typeorm";

// AI scan recovery, stop and progress (#530): running time for the 48 h cap, stop reason and
// who stopped, step claims for the heartbeat reaper, and probe durations for the estimate.
export class AddAiScanRecovery1842825600000 implements MigrationInterface {
  name = "AddAiScanRecovery1842825600000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "ai_scan" ADD "running_ms" bigint NOT NULL DEFAULT '0'`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan" ADD "stop_reason" character varying(200)`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan" ADD "step_attempt" integer NOT NULL DEFAULT '0'`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan" ADD "requeued_at" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan" ADD "probe_ms" jsonb NOT NULL DEFAULT '[]'`,
    );
    await queryRunner.query(`ALTER TABLE "ai_scan" ADD "stoppedById" uuid`);
    await queryRunner.query(
      `ALTER TABLE "ai_scan" ADD CONSTRAINT "FK_273b3e3908d8b84664c7147fca8" FOREIGN KEY ("stoppedById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "ai_scan" DROP CONSTRAINT "FK_273b3e3908d8b84664c7147fca8"`,
    );
    await queryRunner.query(`ALTER TABLE "ai_scan" DROP COLUMN "stoppedById"`);
    await queryRunner.query(`ALTER TABLE "ai_scan" DROP COLUMN "probe_ms"`);
    await queryRunner.query(`ALTER TABLE "ai_scan" DROP COLUMN "requeued_at"`);
    await queryRunner.query(`ALTER TABLE "ai_scan" DROP COLUMN "step_attempt"`);
    await queryRunner.query(`ALTER TABLE "ai_scan" DROP COLUMN "stop_reason"`);
    await queryRunner.query(`ALTER TABLE "ai_scan" DROP COLUMN "running_ms"`);
  }
}
