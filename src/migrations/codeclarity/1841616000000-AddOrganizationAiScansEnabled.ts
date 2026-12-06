import { MigrationInterface, QueryRunner } from "typeorm";

// The per-organization AI scans switch (#516), off by default.
export class AddOrganizationAiScansEnabled1841616000000 implements MigrationInterface {
  name = "AddOrganizationAiScansEnabled1841616000000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "organization" ADD "ai_scans_enabled" boolean NOT NULL DEFAULT false`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "organization" DROP COLUMN "ai_scans_enabled"`,
    );
  }
}
