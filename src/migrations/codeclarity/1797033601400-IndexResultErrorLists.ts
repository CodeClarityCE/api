import { MigrationInterface, QueryRunner } from "typeorm";

// A copy of NEEDS_CLEANING in result-error-cleanup.ts as it was when this migration was written.
const NEEDS_CLEANING = `(
  (CASE WHEN jsonb_typeof(result -> 'analysis_info' -> 'errors') = 'array'
    THEN jsonb_array_length(result -> 'analysis_info' -> 'errors') >
      CASE WHEN (result -> 'analysis_info' ->> 'status' = 'failure' AND plugin IN ('js-sbom', 'php-sbom', 'codeql')) THEN 1 ELSE 0 END
  END)
  OR
  (CASE WHEN jsonb_typeof(result -> 'analysisInfo' -> 'errors') = 'array'
    THEN jsonb_array_length(result -> 'analysisInfo' -> 'errors') >
      CASE WHEN (result -> 'analysisInfo' ->> 'status' = 'failure' AND plugin IN ('js-sbom', 'php-sbom', 'codeql')) THEN 1 ELSE 0 END
  END)
)`;

// Lists the results whose error lists the clean-up still has to shorten.
export class IndexResultErrorLists1797033601400 implements MigrationInterface {
  name = "IndexResultErrorLists1797033601400";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE INDEX "idx_result_error_lists" ON "result" ("id") WHERE ${NEEDS_CLEANING}`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_result_error_lists"`);
  }
}
