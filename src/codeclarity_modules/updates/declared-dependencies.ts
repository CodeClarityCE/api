import type { DataSource } from "typeorm";

import { currentAnalysesSql } from "src/codeclarity_modules/vulnerability_instances/current-analysis";

import { fromRegistry } from "./declared-constraint";
import { UpdateEcosystem } from "./updates.types";

/** One top-level dependency a workspace of a project's current analysis declares. */
export interface DeclaredDependency {
  project_id: string;
  project_name: string;
  analysis_id: string;
  ecosystem: UpdateEcosystem;
  /** As the SBOM names it, such as "NPM" or "COMPOSER" */
  package_manager: string | null;
  workspace: string;
  name: string;
  /** The version the analysis resolved */
  version: string;
  /** The declared constraint; null when the SBOM recorded none */
  constraint: string | null;
  dev: boolean;
}

const ECOSYSTEM_OF_PLUGIN: Record<string, UpdateEcosystem> = {
  "js-sbom": UpdateEcosystem.Npm,
  "php-sbom": UpdateEcosystem.Packagist,
};

// An SBOM list as a JSON array, empty when it is missing or not an array.
const list = (path: string): string =>
  `CASE WHEN jsonb_typeof(${path}) = 'array' THEN ${path} ELSE '[]'::jsonb END`;

/**
 * The declared top-level dependencies of each project's current analysis in the organization,
 * from the newest js-sbom and php-sbom result. Optionally one project only.
 */
export async function declaredDependencies(
  dataSource: DataSource,
  orgId: string,
  projectId?: string,
): Promise<DeclaredDependency[]> {
  const rows: (Omit<DeclaredDependency, "ecosystem"> & { plugin: string })[] =
    await dataSource.query(
      `WITH current AS (${currentAnalysesSql("$1")}),
       sbom AS (
         SELECT DISTINCT ON (r."analysisId", r.plugin) r."analysisId", r.plugin, r.result
         FROM result r JOIN current c ON c.id = r."analysisId"
         WHERE r.plugin IN ('js-sbom', 'php-sbom')
         ORDER BY r."analysisId", r.plugin, r.created_on DESC
       )
       SELECT c."projectId" AS project_id, p.name AS project_name, c.id AS analysis_id,
         s.plugin, s.result->'analysis_info'->>'package_manager' AS package_manager,
         ws.key AS workspace, l.dev, dep->>'name' AS name, dep->>'version' AS version,
         dep->>'constraint' AS constraint
       FROM current c
       JOIN project p ON p.id = c."projectId"
       JOIN sbom s ON s."analysisId" = c.id
       CROSS JOIN LATERAL jsonb_each(
         CASE WHEN jsonb_typeof(s.result->'workspaces') = 'object' THEN s.result->'workspaces' ELSE '{}'::jsonb END
       ) ws
       CROSS JOIN LATERAL (VALUES ('dependencies', false), ('dev_dependencies', true)) l(key, dev)
       CROSS JOIN LATERAL jsonb_array_elements(${list("ws.value->'start'->l.key")}) dep
       WHERE ($2::uuid IS NULL OR c."projectId" = $2::uuid)
         AND dep->>'name' IS NOT NULL AND dep->>'version' IS NOT NULL`,
      [orgId, projectId ?? null],
    );

  // A package both a workspace's prod and dev lists name counts once, as prod.
  const seen = new Map<string, DeclaredDependency>();
  for (const { plugin, ...row } of rows) {
    const ecosystem = ECOSYSTEM_OF_PLUGIN[plugin]!;
    // Composer lists platform requirements such as "php" and "ext-json".
    if (ecosystem === UpdateEcosystem.Packagist && !row.name.includes("/"))
      continue;
    if (!fromRegistry(row.constraint)) continue;
    const key = JSON.stringify([
      row.project_id,
      row.workspace,
      ecosystem,
      row.name,
    ]);
    const earlier = seen.get(key);
    if (earlier && !earlier.dev) continue;
    seen.set(key, { ...row, ecosystem });
  }
  return [...seen.values()];
}
