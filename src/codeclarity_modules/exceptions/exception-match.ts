/** Condition on exception `e` covering vulnerability instance `i`, whether or not it is active. */
export const EXCEPTION_COVERS_SQL = `e."organizationId" = i."organizationId"
    AND (e."projectId" IS NULL OR e."projectId" = i."projectId")
    AND upper(e.vulnerability_id) IN (
      SELECT upper(v) FROM unnest(i.aliases || ARRAY[i.vulnerability_id, i.analysis_vulnerability_id]::varchar[]) v)
    AND (e.package IS NULL OR e.package = i.package)
    AND (e.ecosystem IS NULL OR e.ecosystem = i.ecosystem)
    AND (e.version IS NULL OR e.version = i.installed_version)`;

/**
 * Condition on exception `alias` not yet ended or expired at `at`, an SQL
 * timestamp expression such as `now()`.
 */
export function exceptionLiveSql(at: string, alias = "e"): string {
  return `(${alias}.ended_on IS NULL OR ${alias}.ended_on > ${at})
    AND (${alias}.expires_on IS NULL OR ${alias}.expires_on > ${at})`;
}

/**
 * Condition on exception `e` matching vulnerability instance `i` and being
 * active at `at`, an SQL timestamp expression such as `now()` (ADR 0028).
 */
function exceptionMatchesSql(at: string): string {
  return `${EXCEPTION_COVERS_SQL}
    AND e.created_on <= ${at}
    AND ${exceptionLiveSql(at)}`;
}

/**
 * The newest exception `e` matching instance `i` at `at`, selecting `columns`;
 * `joins` may add tables to read them from.
 */
export function newestExceptionSql(
  columns: string,
  at: string,
  joins = "",
): string {
  return `SELECT ${columns}
  FROM vulnerability_exception e ${joins}
  WHERE ${exceptionMatchesSql(at)}
  ORDER BY e.created_on DESC, e.id
  LIMIT 1`;
}

/** Condition on instance `i` holding when an exception active at `at` matches it. */
export function exceptedSql(at: string): string {
  return `EXISTS (SELECT 1 FROM vulnerability_exception e WHERE ${exceptionMatchesSql(at)})`;
}

/** An SQL timestamp as an ISO string in UTC, as the API returns dates. */
export const isoSql = (column: string): string =>
  `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

/** A joined user's full name, or null once that account is deleted. */
export const userNameSql = (alias: string): string =>
  `CASE WHEN ${alias}.id IS NULL THEN NULL ELSE ${alias}.first_name || ' ' || ${alias}.last_name END`;

/** JSON of the newest exception matching instance `i` now, or null; see InstanceException. */
export const INSTANCE_EXCEPTION_SQL = `(${newestExceptionSql(
  `json_build_object('id', e.id, 'kind', e.kind,
    'justification', e.justification, 'statement', e.statement, 'external_url', e.external_url,
    'expires_on', ${isoSql("e.expires_on")},
    'created_by_name', ${userNameSql("u")},
    'created_on', ${isoSql("e.created_on")})`,
  "now()",
  `LEFT JOIN "user" u ON u.id = e."createdById"`,
)})`;
