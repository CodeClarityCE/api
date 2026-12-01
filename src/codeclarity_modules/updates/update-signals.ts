import type { DataSource } from "typeorm";

import { compareVersions } from "src/codeclarity_modules/remediations/fix-versions";
import { currentAnalysesSql } from "src/codeclarity_modules/vulnerability_instances/current-analysis";

import type { DeclaredDependency } from "./declared-dependencies";
import { packageKey } from "./published-versions";
import {
  type AvailableUpdate,
  type AvailableUpdateProject,
  UpdateEcosystem,
} from "./updates.types";

const NEW_FOR_MS = 24 * 60 * 60 * 1000;

/** The fields of a row and its projects that `withSignals` fills in. */
type Signals = "is_new" | "done_count" | "total_count";
export type UnsignalledRow = Omit<AvailableUpdate, Signals | "projects"> & {
  projects: Omit<AvailableUpdateProject, "stale">[];
};

/** Ids of the organization's projects whose current analysis is older than its freshness threshold. */
export async function staleProjects(
  dataSource: DataSource,
  orgId: string,
): Promise<Set<string>> {
  const rows: { project_id: string }[] = await dataSource.query(
    `SELECT c."projectId" AS project_id
     FROM (${currentAnalysesSql("$1")}) c
     JOIN analysis a ON a.id = c.id
     JOIN organization o ON o.id = $1
     WHERE a.created_on < now() - make_interval(days => o.freshness_threshold_days)`,
    [orgId],
  );
  return new Set(rows.map((r) => r.project_id));
}

/** The oldest registry fetch among the packages read; null when none was fetched. */
export async function versionsFetchedOn(
  knowledge: DataSource,
  packages: { ecosystem: UpdateEcosystem; name: string }[],
): Promise<Date | null> {
  if (packages.length === 0) return null;
  const [row]: { fetched: Date | null }[] = await knowledge.query(
    `SELECT min(fetched_at) AS fetched FROM package
     WHERE (name, language) IN (SELECT * FROM unnest($1::text[], $2::text[]))`,
    [
      packages.map((p) => p.name),
      packages.map((p) =>
        p.ecosystem === UpdateEcosystem.Packagist ? "php" : "javascript",
      ),
    ],
  );
  return row?.fetched ? new Date(row.fetched) : null;
}

// The lowest version each project resolves of each package, by project then package key.
function lowestResolved(
  declared: DeclaredDependency[],
): Map<string, Map<string, string>> {
  const byProject = new Map<string, Map<string, string>>();
  for (const d of declared) {
    const own = byProject.get(d.project_id) ?? new Map<string, string>();
    const key = packageKey(d.ecosystem, d.name);
    const lowest = own.get(key);
    if (!lowest || compareVersions(d.version, lowest) < 0)
      own.set(key, d.version);
    byProject.set(d.project_id, own);
  }
  return byProject;
}

/**
 * Adds the "new" flag, the done and total project counts and each project's stale flag.
 * A project declaring a row's packages is done once it resolves each target or later.
 */
export function withSignals(
  rows: UnsignalledRow[],
  declared: DeclaredDependency[],
  stale: Set<string>,
  now: Date,
): AvailableUpdate[] {
  const resolved = lowestResolved(declared);
  return rows.map((row) => {
    let total = 0;
    let done = 0;
    for (const own of resolved.values()) {
      const versions = row.members.flatMap((m) => {
        const version = own.get(packageKey(m.ecosystem, m.package));
        return version ? [{ version, target: m.target_version }] : [];
      });
      if (versions.length === 0) continue;
      total++;
      if (versions.every((v) => compareVersions(v.version, v.target) >= 0))
        done++;
    }
    const sinceEligible = now.getTime() - row.eligible_on.getTime();
    return {
      ...row,
      is_new: sinceEligible >= 0 && sinceEligible < NEW_FOR_MS,
      done_count: done,
      total_count: total,
      projects: row.projects.map((p) => ({
        ...p,
        stale: stale.has(p.project_id),
      })),
    };
  });
}
