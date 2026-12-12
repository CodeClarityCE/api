// The keys a stored plugin output keeps its analysis info under.
const INFO_KEYS = ["analysis_info", "analysisInfo"];

// Plugins whose failed runs add their own error last.
const LAST_ERROR_IS_OWN = `('js-sbom', 'php-sbom', 'codeql')`;

const keepsLast = (key: string): string =>
  `(result -> '${key}' ->> 'status' = 'failure' AND plugin IN ${LAST_ERROR_IS_OWN})`;

// Whether the error list under one key holds more than the run's own error.
const needsCleaning = (key: string): string => {
  const errors = `result -> '${key}' -> 'errors'`;
  return `(CASE WHEN jsonb_typeof(${errors}) = 'array' THEN jsonb_array_length(${errors}) > CASE WHEN ${keepsLast(key)} THEN 1 ELSE 0 END END)`;
};

/**
 * The rows that need cleaning. The partial index of migration
 * 1797033601400-IndexResultErrorLists holds a copy of it: keep them equal.
 */
const NEEDS_CLEANING = `(${INFO_KEYS.map(needsCleaning).join(" OR ")})`;

// The error list to store under one key: the last error of such a failed run, else null.
const ownErrors = (key: string): string =>
  `CASE WHEN ${keepsLast(key)} THEN jsonb_build_array(result -> '${key}' -> 'errors' -> -1) ELSE 'null'::jsonb END`;

const CLEANED = INFO_KEYS.reduce(
  (value, key) =>
    `CASE WHEN ${needsCleaning(key)} THEN jsonb_set(${value}, '{${key},errors}', ${ownErrors(key)}) ELSE ${value} END`,
  "result",
);

// The next rows to clean, in id order, after the given id when there is one.
export const batchQuery = (after: boolean): string =>
  `SELECT id FROM "result" WHERE ${NEEDS_CLEANING}${after ? " AND id > $2::uuid" : ""} ORDER BY id LIMIT $1`;

const batch = (after: boolean): string => `
  WITH batch AS (${batchQuery(after)}), cleaned AS (
    UPDATE "result" SET result = ${CLEANED}
    FROM batch WHERE "result".id = batch.id
    RETURNING "result".id
  )
  SELECT id FROM cleaned ORDER BY id`;

export interface Queryable {
  query(sql: string, parameters?: unknown[]): Promise<unknown>;
}

export interface ResultErrorCleanup {
  batches: number;
  cleaned: number;
}

/** A clean-up that stopped, with how far it got. */
export class ResultErrorCleanupStopped extends Error {
  constructor(
    readonly batches: number,
    readonly lastId: string | null,
    readonly reason: unknown,
  ) {
    super("Result error clean-up stopped");
  }
}

/**
 * Keeps only each stored plugin result's own error: the last one of a failed
 * js-sbom, php-sbom or codeql run, and none otherwise. Picks the rows from a
 * partial index, in id order and in batches that each run in their own
 * transaction, so it can stop and run again.
 */
export async function cleanResultErrors(
  db: Queryable,
  batchSize = 200,
): Promise<ResultErrorCleanup> {
  let last: string | null = null;
  let batches = 0;
  let cleaned = 0;
  for (;;) {
    let rows: { id: string }[];
    try {
      rows = (await db.query(
        batch(last !== null),
        last === null ? [batchSize] : [batchSize, last],
      )) as { id: string }[];
    } catch (error) {
      throw new ResultErrorCleanupStopped(batches, last, error);
    }
    if (rows.length === 0) return { batches, cleaned };
    batches += 1;
    cleaned += rows.length;
    last = rows.at(-1)!.id;
  }
}
