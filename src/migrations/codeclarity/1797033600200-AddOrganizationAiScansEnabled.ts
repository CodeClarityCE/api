import { MigrationInterface, QueryRunner } from "typeorm";

// The per-organization AI scans switch, off by default.
export class AddOrganizationAiScansEnabled1797033600200 implements MigrationInterface {
  name = "AddOrganizationAiScansEnabled1797033600200";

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
