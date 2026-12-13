import { MigrationInterface, QueryRunner } from "typeorm";

// Lets an analysis store branch and tag names of up to 255 characters.
export class WidenAnalysisBranchAndTag1797033601200 implements MigrationInterface {
  name = "WidenAnalysisBranchAndTag1797033601200";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "analysis" ALTER COLUMN "branch" TYPE character varying(255), ALTER COLUMN "tag" TYPE character varying(255)`,
    );
  }

  // Fails rather than cut names when one is longer than 25 characters.
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "analysis" ALTER COLUMN "branch" TYPE character varying(25), ALTER COLUMN "tag" TYPE character varying(25)`,
    );
  }
}
