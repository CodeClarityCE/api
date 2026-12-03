/** Condition on exception `e` covering vulnerability instance `i`, whether or not it is active. */
export const EXCEPTION_COVERS_SQL = `e."organizationId" = i."organizationId"
    AND (e."projectId" IS NULL OR e."projectId" = i."projectId")
    AND upper(e.vulnerability_id) IN (
      SELECT upper(v) FROM unnest(i.aliases || ARRAY[i.vulnerability_id, i.analysis_vulnerability_id]::varchar[]) v)
    AND (e.package IS NULL OR e.package = i.package)
    AND (e.ecosystem IS NULL OR e.ecosystem = i.ecosystem)
    AND (e.version IS NULL OR e.version = i.installed_version)`;

/**
 * Condition on exception `e` matching vulnerability instance `i` and being
 * active at `at`, an SQL timestamp expression such as `now()` (ADR 0028).
 */
export function exceptionMatchesSql(at: string): string {
  return `${EXCEPTION_COVERS_SQL}
    AND e.created_on <= ${at}
    AND (e.ended_on IS NULL OR e.ended_on > ${at})
    AND (e.expires_on IS NULL OR e.expires_on > ${at})`;
}

/** Condition on instance `i` holding when an exception active at `at` matches it. */
export function exceptedSql(at: string): string {
  return `EXISTS (SELECT 1 FROM vulnerability_exception e WHERE ${exceptionMatchesSql(at)})`;
}

const iso = (column: string): string =>
  `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

/** JSON of the newest exception matching instance `i` now, or null; see InstanceException. */
export const INSTANCE_EXCEPTION_SQL = `(SELECT json_build_object('id', e.id, 'kind', e.kind,
    'justification', e.justification, 'statement', e.statement, 'external_url', e.external_url,
    'expires_on', ${iso("e.expires_on")},
    'created_by_name', CASE WHEN u.id IS NULL THEN NULL ELSE u.first_name || ' ' || u.last_name END,
    'created_on', ${iso("e.created_on")})
  FROM vulnerability_exception e
  LEFT JOIN "user" u ON u.id = e."createdById"
  WHERE ${exceptionMatchesSql("now()")}
  ORDER BY e.created_on DESC, e.id
  LIMIT 1)`;
