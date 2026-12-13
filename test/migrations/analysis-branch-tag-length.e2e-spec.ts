import { readdirSync } from "fs";
import { join } from "path";
import { Client } from "pg";
import { DataSource, type MigrationInterface } from "typeorm";

import { WidenAnalysisBranchAndTag1797033601200 as Migration } from "../../src/migrations/codeclarity/1797033601200-WidenAnalysisBranchAndTag";

const connection = {
  host: process.env["TEST_PG_HOST"] ?? "localhost",
  port: parseInt(process.env["TEST_PG_PORT"] ?? "5432", 10),
  user: process.env["TEST_PG_USER"] ?? "postgres",
  password: process.env["TEST_PG_PASSWORD"] ?? "!ChangeMe!",
};
const database = `test_analysis_ref_length_${process.pid}_${Date.now()}`;
const MIGRATIONS_DIR = join(__dirname, "../../src/migrations/codeclarity");
const ROOT = join(__dirname, "../..");

async function admin(sql: string): Promise<void> {
  const client = new Client({ ...connection, database: "postgres" });
  await client.connect();
  await client.query(sql);
  await client.end();
}

// Every codeclarity migration class, oldest first.
function migrations(): (new () => MigrationInterface)[] {
  return readdirSync(MIGRATIONS_DIR)
    .filter((file) => file.endsWith(".ts"))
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

describe("Analysis branch and tag length migration", () => {
  let source: DataSource;

  const run = async (step: "up" | "down"): Promise<void> => {
    const runner = source.createQueryRunner();
    await new Migration()[step](runner);
    await runner.release();
  };

  // Schema changes the entities still want on the analysis branch and tag after the migrations.
  const drift = async (): Promise<string[]> => {
    const entities = new DataSource({
      type: "postgres",
      host: connection.host,
      port: connection.port,
      username: connection.user,
      password: connection.password,
      database,
      entities: [
        join(ROOT, "src/base_modules/!(plugins)/**/*.entity.ts"),
        join(ROOT, "src/codeclarity_modules/!(knowledge)/**/*.entity.ts"),
      ],
    });
    await entities.initialize();
    try {
      const log = await entities.driver.createSchemaBuilder().log();
      return log.upQueries
        .map((q) => q.query)
        .filter((q) => /"analysis".*"(branch|tag)"/.test(q));
    } finally {
      await entities.destroy();
    }
  };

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

  it("gives the columns the length the entity describes", async () => {
    expect(await drift()).toEqual([]);
  }, 60000);

  const lengths = (): Promise<{ column_name: string; length: number }[]> =>
    source.query(
      `SELECT column_name, character_maximum_length AS length
       FROM information_schema.columns
       WHERE table_name = 'analysis' AND column_name IN ('branch', 'tag')
       ORDER BY column_name`,
    );

  it("reverts and applies again, keeping stored names", async () => {
    await source.query(
      `INSERT INTO analysis (created_on, config, status, steps, branch, tag)
       VALUES (now(), '{}', 'completed', '[]', 'main', 'v1.0.0')`,
    );

    await run("down");
    expect(await lengths()).toEqual([
      { column_name: "branch", length: 25 },
      { column_name: "tag", length: 25 },
    ]);

    await run("up");
    expect(await lengths()).toEqual([
      { column_name: "branch", length: 255 },
      { column_name: "tag", length: 255 },
    ]);
    expect(await source.query(`SELECT branch, tag FROM analysis`)).toEqual([
      { branch: "main", tag: "v1.0.0" },
    ]);
  }, 60000);
});
