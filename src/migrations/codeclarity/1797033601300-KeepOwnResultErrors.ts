import { MigrationInterface, QueryRunner } from "typeorm";

// The keys a stored plugin output keeps its analysis info under.
const INFO_KEYS = ["analysis_info", "analysisInfo"];

// Plugins whose failed runs add their own error last.
const LAST_ERROR_IS_OWN = `('js-sbom', 'php-sbom', 'codeql')`;

const keepsLast = (key: string): string =>
  `(r.result -> '${key}' ->> 'status' = 'failure' AND r.plugin IN ${LAST_ERROR_IS_OWN})`;

// Whether the error list under one key holds more than the run's own error.
const needsCleaning = (key: string): string => {
  const errors = `r.result -> '${key}' -> 'errors'`;
  return `(jsonb_typeof(${errors}) = 'array' AND jsonb_array_length(${errors}) > CASE WHEN ${keepsLast(key)} THEN 1 ELSE 0 END)`;
};

// The error list to store under one key: the last error of such a failed run, else null.
const ownErrors = (key: string): string =>
  `CASE WHEN ${keepsLast(key)} THEN jsonb_build_array(r.result -> '${key}' -> 'errors' -> -1) ELSE 'null'::jsonb END`;

/**
 * Keeps only each stored plugin result's own error: the last one of a failed
 * js-sbom, php-sbom or codeql run, and none otherwise.
 */
export class KeepOwnResultErrors1797033601300 implements MigrationInterface {
  name = "KeepOwnResultErrors1797033601300";

  public async up(queryRunner: QueryRunner): Promise<void> {
    const cleaned = INFO_KEYS.reduce(
      (value, key) =>
        `CASE WHEN ${needsCleaning(key)} THEN jsonb_set(${value}, '{${key},errors}', ${ownErrors(key)}) ELSE ${value} END`,
      "r.result",
    );
    await queryRunner.query(
      `UPDATE "result" r SET result = ${cleaned}
       WHERE ${INFO_KEYS.map(needsCleaning).join(" OR ")}`,
    );
  }

  public async down(): Promise<void> {
    // The removed errors are not restored.
  }
}
