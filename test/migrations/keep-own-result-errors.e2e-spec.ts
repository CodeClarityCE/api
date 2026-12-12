import { readdirSync } from "fs";
import { join } from "path";
import { Client } from "pg";
import { DataSource, type MigrationInterface } from "typeorm";

import { isNoLockfileResult } from "../../src/codeclarity_modules/experiments/experiment-row-copy";
import { KeepOwnResultErrors1797033601300 as Migration } from "../../src/migrations/codeclarity/1797033601300-KeepOwnResultErrors";

const connection = {
  host: process.env["TEST_PG_HOST"] ?? "localhost",
  port: parseInt(process.env["TEST_PG_PORT"] ?? "5432", 10),
  user: process.env["TEST_PG_USER"] ?? "postgres",
  password: process.env["TEST_PG_PASSWORD"] ?? "!ChangeMe!",
};
const database = `test_keep_own_result_errors_${process.pid}_${Date.now()}`;
const MIGRATIONS_DIR = join(__dirname, "../../src/migrations/codeclarity");
const MIGRATION = "1797033601300";

async function admin(sql: string): Promise<void> {
  const client = new Client({ ...connection, database: "postgres" });
  await client.connect();
  await client.query(sql);
  await client.end();
}

// Codeclarity migration classes before the one under test, oldest first.
function migrations(): (new () => MigrationInterface)[] {
  return readdirSync(MIGRATIONS_DIR)
    .filter((file) => file.endsWith(".ts") && file < MIGRATION)
    .sort()
    .map(
      (file) =>
        Object.values(
          require(join(MIGRATIONS_DIR, file)) as Record<
            string,
            new () => MigrationInterface
          >,
        )[0]!,
    );
}

const error = (text: string) => ({
  public_error: { description: `public ${text}`, key: "GenericException" },
  private_error: { description: text, key: "GenericException" },
});

const output = (status: string, errors: unknown, key = "analysis_info") => ({
  workspaces: {},
  [key]: { status, errors },
});

describe("KeepOwnResultErrors migration", () => {
  let source: DataSource;

  const run = async (): Promise<void> => {
    const runner = source.createQueryRunner();
    await new Migration().up(runner);
    await runner.release();
  };

  const insert = async (plugin: string, result: unknown): Promise<string> => {
    const rows = (await source.query(
      `INSERT INTO result (result, plugin) VALUES ($1, $2) RETURNING id`,
      [JSON.stringify(result), plugin],
    )) as { id: string }[];
    return rows[0]!.id;
  };

  const stored = async (id: string): Promise<Record<string, unknown>> => {
    const rows = (await source.query(
      `SELECT result FROM result WHERE id = $1`,
      [id],
    )) as { result: Record<string, unknown> }[];
    return rows[0]!.result;
  };

  const all = async (): Promise<unknown> =>
    source.query(`SELECT id, result FROM result ORDER BY id`);

  beforeAll(async () => {
    await admin(`CREATE DATABASE ${database}`);
    source = new DataSource({
      type: "postgres",
      host: connection.host,
      port: connection.port,
      username: connection.user,
      password: connection.password,
      database,
      migrations: migrations(),
      extra: { max: 1 },
    });
    await source.initialize();
    await source.runMigrations();
  }, 60000);

  afterAll(async () => {
    await source.destroy();
    await admin(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
  });

  beforeEach(async () => {
    await source.query(`DELETE FROM result`);
  });

  it.each(["js-sbom", "php-sbom", "vuln-finder", "license-finder", "codeql"])(
    "empties the errors of a %s success",
    async (plugin) => {
      const id = await insert(
        plugin,
        output("success", [error("a"), error("b")]),
      );

      await run();

      expect(await stored(id)).toEqual(output("success", null));
    },
  );

  it.each(["js-sbom", "php-sbom", "codeql"])(
    "keeps only the last error of a %s failure",
    async (plugin) => {
      const id = await insert(
        plugin,
        output("failure", [error("a"), error("b"), error("own")]),
      );

      await run();

      expect(await stored(id)).toEqual(output("failure", [error("own")]));
    },
  );

  it.each(["vuln-finder", "license-finder", "other-plugin"])(
    "empties the errors of a %s failure",
    async (plugin) => {
      const id = await insert(plugin, output("failure", [error("a")]));

      await run();

      expect(await stored(id)).toEqual(output("failure", null));
    },
  );

  it("cleans the errors under the camelCase key", async () => {
    const failure = await insert(
      "js-sbom",
      output("failure", [error("a"), error("own")], "analysisInfo"),
    );
    const success = await insert(
      "js-sbom",
      output("success", [error("a")], "analysisInfo"),
    );

    await run();

    expect(await stored(failure)).toEqual(
      output("failure", [error("own")], "analysisInfo"),
    );
    expect(await stored(success)).toEqual(
      output("success", null, "analysisInfo"),
    );
  });

  it("leaves results that hold only their own errors as they are", async () => {
    const results = [
      output("success", []),
      output("success", null),
      output("failure", [error("own")]),
      output("failure", [error("own")], "analysisInfo"),
      output("failure", null),
      { workspaces: {} },
      { failure_reason: "the project could not be loaded" },
      [1, 2],
    ];
    for (const result of results) await insert("js-sbom", result);
    await insert("vuln-finder", output("failure", []));
    const before = await all();

    await run();

    expect(await all()).toEqual(before);
  });

  it("changes nothing when it runs again", async () => {
    await insert("js-sbom", output("failure", [error("a"), error("own")]));
    await insert("vuln-finder", output("success", [error("a")]));
    await insert("codeql", output("failure", [error("a"), error("own")]));
    await run();
    const once = await all();

    await run();

    expect(await all()).toEqual(once);
  });

  it("still finds a failed js-sbom result without a lockfile", async () => {
    const id = await insert(
      "js-sbom",
      output("failure", [
        error("Unable to parse lock file, error: x"),
        error("Unable to parse package file, error: no lock file found"),
      ]),
    );

    await run();

    expect(isNoLockfileResult(await stored(id))).toBe(true);
  });
});
