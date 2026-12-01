import { MigrationInterface, QueryRunner } from "typeorm";

// Records when the knowledge service last downloaded each package; existing rows stay null.
export class AddPackageFetchedAt1796472000000 implements MigrationInterface {
  name = "AddPackageFetchedAt1796472000000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "package" ADD "fetched_at" TIMESTAMP WITH TIME ZONE`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "package" DROP COLUMN "fetched_at"`);
  }
}
