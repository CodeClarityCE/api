import { MigrationInterface, QueryRunner } from "typeorm";

// Days a version must have been published before the Updates list offers it.
export class AddOrganizationMinimumReleaseAge1796515200000 implements MigrationInterface {
  name = "AddOrganizationMinimumReleaseAge1796515200000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "organization" ADD "minimum_release_age_days" integer NOT NULL DEFAULT '2'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "organization" DROP COLUMN "minimum_release_age_days"`,
    );
  }
}
