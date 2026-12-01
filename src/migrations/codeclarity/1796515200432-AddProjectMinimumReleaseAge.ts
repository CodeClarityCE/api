import { MigrationInterface, QueryRunner } from "typeorm";

// A project's own minimum release age; null uses the organization's.
export class AddProjectMinimumReleaseAge1796515200432 implements MigrationInterface {
  name = "AddProjectMinimumReleaseAge1796515200432";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "project" ADD "minimum_release_age_days" integer`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "project" DROP COLUMN "minimum_release_age_days"`,
    );
  }
}
