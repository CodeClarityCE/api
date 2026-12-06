import { MigrationInterface, QueryRunner } from "typeorm";

// AI scan finding reviews (#506): review history, the current state, New marks and carry-over.
export class AddAiScanFindingReviews1841356800000 implements MigrationInterface {
  name = "AddAiScanFindingReviews1841356800000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "ai_scan_finding_review" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "state" character varying(20) NOT NULL, "note" text, "expires_on" TIMESTAMP WITH TIME ZONE, "source" character varying(20) NOT NULL, "carried_from_scan_on" TIMESTAMP WITH TIME ZONE, "created_on" TIMESTAMP WITH TIME ZONE NOT NULL, "findingId" uuid NOT NULL, "authorId" uuid, CONSTRAINT "PK_0f35460d5ede645c143fa767095" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_e7d954b6f6ec512e943c2436a8" ON "ai_scan_finding_review" ("findingId", "created_on")`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan_finding" ADD "review_state" character varying(20) NOT NULL DEFAULT 'unreviewed'`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan_finding" ADD "review_expires_on" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan_finding" ADD "is_new" boolean`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan" ADD "findings_matched_on" TIMESTAMP WITH TIME ZONE`,
    );
    // Scans that ended before this release are not matched or announced again.
    await queryRunner.query(
      `UPDATE "ai_scan" SET "findings_matched_on" = now() WHERE "status" IN ('finished', 'stopped', 'failed')`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan_finding_review" ADD CONSTRAINT "FK_c9a4d14dfde98f3d2d93b84ccf8" FOREIGN KEY ("findingId") REFERENCES "ai_scan_finding"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan_finding_review" ADD CONSTRAINT "FK_ef8fe05a80c56ac0b00c27395a8" FOREIGN KEY ("authorId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "ai_scan_finding_review" DROP CONSTRAINT "FK_ef8fe05a80c56ac0b00c27395a8"`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan_finding_review" DROP CONSTRAINT "FK_c9a4d14dfde98f3d2d93b84ccf8"`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan" DROP COLUMN "findings_matched_on"`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan_finding" DROP COLUMN "is_new"`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan_finding" DROP COLUMN "review_expires_on"`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan_finding" DROP COLUMN "review_state"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_e7d954b6f6ec512e943c2436a8"`,
    );
    await queryRunner.query(`DROP TABLE "ai_scan_finding_review"`);
  }
}
