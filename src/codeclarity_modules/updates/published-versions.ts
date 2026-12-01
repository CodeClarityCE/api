import type { DataSource } from "typeorm";

import type { PublishedVersion } from "./update-targets";
import { UpdateEcosystem } from "./updates.types";

/** The knowledge `package.language` of each ecosystem. */
export const LANGUAGE_OF: Record<UpdateEcosystem, string> = {
  [UpdateEcosystem.Npm]: "javascript",
  [UpdateEcosystem.Packagist]: "php",
};

// Before this, a date is Go's zero time or a placeholder, not a publish date.
const EARLIEST_PUBLISH = Date.UTC(1990, 0, 1);

/** A publish date as a mirror stored it; null when missing or a placeholder. */
function publishDate(value: string | null): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) || date.getTime() < EARLIEST_PUBLISH
    ? null
    : date;
}

/** Key of one package in the maps this module returns. */
export const packageKey = (ecosystem: UpdateEcosystem, name: string): string =>
  `${ecosystem}:${name}`;

/**
 * The known versions of each package with their publish dates, keyed by `packageKey`.
 * npm mirrors store the date as `extra.Time`, Packagist as `extra.time`.
 */
export async function publishedVersions(
  knowledge: DataSource,
  packages: { ecosystem: UpdateEcosystem; name: string }[],
): Promise<Map<string, PublishedVersion[]>> {
  const unique = new Map(
    packages.map((p) => [packageKey(p.ecosystem, p.name), p]),
  );
  const result = new Map<string, PublishedVersion[]>();
  if (unique.size === 0) return result;
  const wanted = [...unique.values()];
  const rows: {
    name: string;
    language: string;
    version: string;
    published: string | null;
  }[] = await knowledge.query(
    `SELECT p.name, p.language, v.version,
       CASE p.language WHEN 'php' THEN v.extra->>'time' ELSE v.extra->>'Time' END AS published
     FROM package p
     JOIN version v ON v.package_id = p.id
     WHERE (p.name, p.language) IN (SELECT * FROM unnest($1::text[], $2::text[]))`,
    [wanted.map((p) => p.name), wanted.map((p) => LANGUAGE_OF[p.ecosystem])],
  );
  for (const row of rows) {
    const ecosystem =
      row.language === "php" ? UpdateEcosystem.Packagist : UpdateEcosystem.Npm;
    const key = packageKey(ecosystem, row.name);
    result.set(key, [
      ...(result.get(key) ?? []),
      { version: row.version, published_on: publishDate(row.published) },
    ]);
  }
  return result;
}
