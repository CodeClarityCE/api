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

const CLEANED = INFO_KEYS.reduce(
  (value, key) =>
    `CASE WHEN ${needsCleaning(key)} THEN jsonb_set(${value}, '{${key},errors}', ${ownErrors(key)}) ELSE ${value} END`,
  "r.result",
);

// Cleans one batch of rows after the given id, in id order.
const BATCH = `
  WITH batch AS (
    SELECT id FROM "result" WHERE $1::uuid IS NULL OR id > $1::uuid ORDER BY id LIMIT $2
  ), cleaned AS (
    UPDATE "result" r SET result = ${CLEANED}
    FROM batch WHERE r.id = batch.id AND (${INFO_KEYS.map(needsCleaning).join(" OR ")})
    RETURNING 1
  )
  SELECT (SELECT id FROM batch ORDER BY id DESC LIMIT 1) AS last,
    (SELECT count(*) FROM cleaned)::int AS cleaned`;

export interface Queryable {
  query(sql: string, parameters?: unknown[]): Promise<unknown>;
}

export interface ResultErrorCleanup {
  batches: number;
  cleaned: number;
}

/**
 * Keeps only each stored plugin result's own error: the last one of a failed
 * js-sbom, php-sbom or codeql run, and none otherwise. Runs in batches of
 * rows in id order, each in its own transaction, so it can stop and run again.
 */
export async function cleanResultErrors(
  db: Queryable,
  batchSize = 200,
): Promise<ResultErrorCleanup> {
  let last: string | null = null;
  let batches = 0;
  let cleaned = 0;
  for (;;) {
    const [row] = (await db.query(BATCH, [last, batchSize])) as {
      last: string | null;
      cleaned: number;
    }[];
    if (!row?.last) return { batches, cleaned };
    batches += 1;
    cleaned += row.cleaned;
    last = row.last;
  }
}
