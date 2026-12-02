import type { DataSource } from "typeorm";

import { versionLicense } from "src/codeclarity_modules/knowledge/package/version-license";
import {
  type PackageSourceRecord,
  type SourceRepository,
  sourceRepository,
} from "src/codeclarity_modules/vulnerability_instances/diff-links";

import {
  ecosystemOfLanguage,
  isPlatformRequirement,
  languageOf,
} from "./ecosystems";
import { packageKey } from "./published-versions";
import { UpdateEcosystem } from "./updates.types";

/** What the knowledge data says about one version of a package. */
export interface VersionFacts {
  /** Its licence expression, else the package's; undefined when neither is known */
  license: string | undefined;
  /** The names of its direct dependencies */
  dependencies: string[];
  /** Everything the mirror stored about the version, as `version.extra` */
  extra: Record<string, unknown>;
  /** The commit the version was published from, when the registry recorded it */
  commit: string | null;
}

/** What the knowledge data says about one package. */
export interface PackageFacts {
  changelog_url: string | null;
  /** Its GitHub or GitLab repository, from its source, else its homepage */
  repository: SourceRepository | null;
  /** Only the versions asked for */
  versions: Map<string, VersionFacts>;
}

/** The releases page of the package's GitHub or GitLab repository, else its homepage. */
function changelogUrl(
  record: PackageSourceRecord,
  repository: SourceRepository | null,
): string | null {
  if (repository) {
    return `${repository.url}${repository.host === "gitlab" ? "/-/releases" : "/releases"}`;
  }
  return record.homepage === "" ? null : record.homepage;
}

// npm's gitHead, else Packagist's source reference, as the mirrors store them.
function publishedCommit(
  ecosystem: UpdateEcosystem,
  extra: Record<string, unknown>,
): string | null {
  const commit =
    ecosystem === UpdateEcosystem.Npm
      ? extra["git_head"]
      : (extra["source"] as { reference?: unknown } | null | undefined)
          ?.reference;
  return typeof commit === "string" && commit !== "" ? commit : null;
}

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
      pairs.map((p) => languageOf(p.ecosystem)),
      pairs.map((p) => p.version),
    ],
  );
  for (const row of rows) {
    const ecosystem = ecosystemOfLanguage(row.language);
    const key = packageKey(ecosystem, row.name);
    let facts = result.get(key);
    if (!facts) {
      const repository = sourceRepository(row);
      facts = {
        changelog_url: changelogUrl(row, repository),
        repository,
        versions: new Map(),
      };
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
        .filter((name) => !isPlatformRequirement(ecosystem, name))
        .sort(),
      extra,
      commit: publishedCommit(ecosystem, extra),
    });
  }
  return result;
}
