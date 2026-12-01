import type { DataSource } from "typeorm";

/** One published version: how long ago, or null when the registry gave no date. */
export interface VersionFixture {
  /** Postgres interval back from now, such as "3 days"; null stores no publish date */
  age: string | null;
  /** Merged into the version's `extra`, such as a licence expression */
  extra?: Record<string, unknown>;
  /** The version's own direct dependencies */
  dependencies?: Record<string, string>;
}

export interface PackageFixture {
  name: string;
  ecosystem?: "npm" | "packagist";
  /** By version: an age such as "3 days", null for no date, or the full fixture */
  versions: Record<string, string | null | VersionFixture>;
  homepage?: string;
  /** The source repository URL, as the mirrors write it */
  source?: string;
  license?: string;
  /** Postgres interval back from now of the last registry fetch; null for never */
  fetchedAge?: string | null;
}

const languageOf = { npm: "javascript", packagist: "php" } as const;
// The publish date key each mirror writes in `version.extra`.
const timeKeyOf = { npm: "Time", packagist: "time" } as const;

/**
 * Seeds knowledge `package` and `version` rows as the npm and Packagist mirrors
 * write them, with publish dates relative to now.
 */
export class KnowledgePackageFixtures {
  constructor(private readonly knowledge: DataSource) {}

  /** Empties the package tables. */
  async clear(): Promise<void> {
    await this.knowledge.query("TRUNCATE package, version CASCADE");
  }

  /** Stores a package and its versions; returns the package id. */
  async publish(fixture: PackageFixture): Promise<string> {
    const ecosystem = fixture.ecosystem ?? "npm";
    const versions = Object.entries(fixture.versions).map(
      ([version, value]) => ({
        version,
        ...(value === null || typeof value === "string"
          ? { age: value }
          : value),
      }),
    );
    const [{ id }] = await this.knowledge.query<{ id: string }[]>(
      `INSERT INTO package (name, language, homepage, latest_version, source, license, fetched_at)
       VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $7::interval IS NULL THEN NULL ELSE now() - $7::interval END)
       RETURNING id`,
      [
        fixture.name,
        languageOf[ecosystem],
        fixture.homepage ?? null,
        versions.at(-1)?.version ?? "",
        fixture.source
          ? JSON.stringify({ Url: fixture.source, Type: "git" })
          : null,
        fixture.license ?? null,
        fixture.fetchedAge === undefined ? "1 hour" : fixture.fetchedAge,
      ],
    );
    for (const v of versions) {
      const [{ published }] = await this.knowledge.query<
        { published: string }[]
      >(
        `SELECT to_char((now() - $1::interval) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS published`,
        [v.age ?? "0 seconds"],
      );
      const extra = {
        ...(v.age === null ? {} : { [timeKeyOf[ecosystem]]: published }),
        ...v.extra,
      };
      await this.knowledge.query(
        `INSERT INTO version (version, dependencies, dev_dependencies, extra, package_id)
         VALUES ($1, $2, '{}', $3, $4)`,
        [
          v.version,
          JSON.stringify(v.dependencies ?? {}),
          JSON.stringify(extra),
          id,
        ],
      );
    }
    return id;
  }
}
