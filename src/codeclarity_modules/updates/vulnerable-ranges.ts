import type { DataSource } from "typeorm";

import type { OSV } from "src/codeclarity_modules/knowledge/osv/osv.entity";
import { affectedRanges } from "src/codeclarity_modules/vulnerability_instances/affected-ranges";
import type { VersionRange } from "src/codeclarity_modules/vulnerability_instances/organization-vulnerabilities.types";

import { packageKey } from "./published-versions";
import { UpdateEcosystem } from "./updates.types";

/** The OSV ecosystem of each ecosystem, as advisories name it. */
const OSV_ECOSYSTEM_OF: Record<UpdateEcosystem, string> = {
  [UpdateEcosystem.Npm]: "npm",
  [UpdateEcosystem.Packagist]: "Packagist",
};

/**
 * The version ranges known vulnerabilities affect in each package, keyed by `packageKey`,
 * from the active OSV records the knowledge data links to the package.
 */
export async function vulnerableRanges(
  knowledge: DataSource,
  packages: { ecosystem: UpdateEcosystem; name: string }[],
): Promise<Map<string, VersionRange[]>> {
  const unique = [
    ...new Map(packages.map((p) => [packageKey(p.ecosystem, p.name), p])),
  ];
  const result = new Map<string, VersionRange[]>();
  if (unique.length === 0) return result;
  const rows: {
    name: string;
    ecosystem: UpdateEcosystem;
    affected: unknown;
  }[] = await knowledge.query(
    `SELECT w.name, w.ecosystem, o.affected
     FROM unnest($1::text[], $2::text[]) w(name, ecosystem)
     JOIN package_vulnerability pv
       ON lower(pv.package_name) = lower(w.name) AND pv.package_ecosystem = w.ecosystem
     JOIN osv o ON o.id = pv.osv_id
     WHERE o.retired_at IS NULL`,
    [unique.map(([, p]) => p.name), unique.map(([, p]) => p.ecosystem)],
  );
  for (const row of rows) {
    const name = row.name.toLowerCase();
    const ranges = affectedRanges([{ affected: row.affected } as OSV])
      .filter(
        (a) =>
          a.package.toLowerCase() === name &&
          (a.ecosystem === null ||
            a.ecosystem === OSV_ECOSYSTEM_OF[row.ecosystem]),
      )
      .flatMap((a) => a.ranges);
    const key = packageKey(row.ecosystem, row.name);
    result.set(key, [...(result.get(key) ?? []), ...ranges]);
  }
  return result;
}
