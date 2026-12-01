import type { DataSource } from "typeorm";

import { versionLicense } from "src/codeclarity_modules/knowledge/package/version-license";
import {
  type PackageSourceRecord,
  sourceRepository,
} from "src/codeclarity_modules/vulnerability_instances/diff-links";

import { LANGUAGE_OF, packageKey } from "./published-versions";
import { UpdateEcosystem } from "./updates.types";

/** What the knowledge data says about one version of a package. */
export interface VersionFacts {
  /** Its licence expression, else the package's; undefined when neither is known */
  license: string | undefined;
  /** The names of its direct dependencies */
  dependencies: string[];
  /** Everything the mirror stored about the version, as `version.extra` */
  extra: Record<string, unknown>;
}

/** What the knowledge data says about one package. */
export interface PackageFacts {
  changelog_url: string | null;
  /** Only the versions asked for */
  versions: Map<string, VersionFacts>;
}

/** The releases page of the package's GitHub or GitLab repository, else its homepage. */
function changelogUrl(record: PackageSourceRecord): string | null {
  const repository = sourceRepository(record);
  if (repository) {
    return `${repository.url}${repository.host === "gitlab" ? "/-/releases" : "/releases"}`;
  }
  return record.homepage === "" ? null : record.homepage;
}

// Composer lists platform requirements such as "php" and "ext-json" among dependencies.
const isPackageName = (ecosystem: UpdateEcosystem, name: string): boolean =>
  ecosystem !== UpdateEcosystem.Packagist || name.includes("/");

/**
 * The changelog link of each package and the facts of the given versions, keyed by `packageKey`.
 * A package the knowledge data lacks is left out.
 */
export async function packageFacts(
  knowledge: DataSource,
  wanted: { ecosystem: UpdateEcosystem; name: string; versions: string[] }[],
): Promise<Map<string, PackageFacts>> {
  const result = new Map<string, PackageFacts>();
  const pairs = wanted.flatMap((p) =>
    [...new Set(p.versions)].map((version) => ({ ...p, version })),
  );
  if (pairs.length === 0) return result;
  const rows: {
    name: string;
    language: string;
    source: PackageSourceRecord["source"];
    homepage: string | null;
    package_license: string | null;
    version: string | null;
    dependencies: Record<string, unknown> | null;
    extra: Record<string, unknown> | null;
  }[] = await knowledge.query(
    `SELECT p.name, p.language, p.source, p.homepage, p.license AS package_license,
       v.version, v.dependencies, v.extra
     FROM unnest($1::text[], $2::text[], $3::text[]) w(name, language, version)
     JOIN package p ON p.name = w.name AND p.language = w.language
     LEFT JOIN version v ON v.package_id = p.id AND v.version = w.version`,
    [
      pairs.map((p) => p.name),
      pairs.map((p) => LANGUAGE_OF[p.ecosystem]),
      pairs.map((p) => p.version),
    ],
  );
  for (const row of rows) {
    const ecosystem =
      row.language === "php" ? UpdateEcosystem.Packagist : UpdateEcosystem.Npm;
    const key = packageKey(ecosystem, row.name);
    let facts = result.get(key);
    if (!facts) {
      facts = { changelog_url: changelogUrl(row), versions: new Map() };
      result.set(key, facts);
    }
    if (row.version === null) continue;
    const extra = row.extra ?? {};
    const license = versionLicense(
      { license: row.package_license ?? "" },
      { extra },
    );
    facts.versions.set(row.version, {
      license: license === "" ? undefined : license,
      dependencies: Object.keys(row.dependencies ?? {})
        .filter((name) => isPackageName(ecosystem, name))
        .sort(),
      extra,
    });
  }
  return result;
}
