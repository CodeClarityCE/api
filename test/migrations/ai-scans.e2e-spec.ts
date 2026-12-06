import { readdirSync } from "fs";
import { join } from "path";
import { Client } from "pg";
import { DataSource, type MigrationInterface } from "typeorm";

import { AddAiScans1797033600000 } from "../../src/migrations/codeclarity/1797033600000-AddAiScans";
import { AddAiScanFindingReviews1841356800000 } from "../../src/migrations/codeclarity/1841356800000-AddAiScanFindingReviews";
import { AddAiScanEndpoints1841702400000 } from "../../src/migrations/codeclarity/1841702400000-AddAiScanEndpoints";
import { AddAnthropicAiScanEndpoints1841788800000 } from "../../src/migrations/codeclarity/1841788800000-AddAnthropicAiScanEndpoints";
import { AddAiScanEndpointConsent1841875200000 } from "../../src/migrations/codeclarity/1841875200000-AddAiScanEndpointConsent";
import { AddAiScanRecordDeletedAt1842393600000 } from "../../src/migrations/codeclarity/1842393600000-AddAiScanRecordDeletedAt";
import { AddAiScanPipeline1842739200000 } from "../../src/migrations/codeclarity/1842739200000-AddAiScanPipeline";
import { AddAiScanRecovery1842825600000 } from "../../src/migrations/codeclarity/1842825600000-AddAiScanRecovery";

// The AI scan migrations, oldest first.
const AI_SCAN_MIGRATIONS = [
  AddAiScans1797033600000,
  AddAiScanFindingReviews1841356800000,
  AddAiScanEndpoints1841702400000,
  AddAnthropicAiScanEndpoints1841788800000,
  AddAiScanEndpointConsent1841875200000,
  AddAiScanRecordDeletedAt1842393600000,
  AddAiScanPipeline1842739200000,
  AddAiScanRecovery1842825600000,
];

const connection = {
  host: process.env["TEST_PG_HOST"] ?? "localhost",
  port: parseInt(process.env["TEST_PG_PORT"] ?? "5432", 10),
  user: process.env["TEST_PG_USER"] ?? "postgres",
  password: process.env["TEST_PG_PASSWORD"] ?? "!ChangeMe!",
};
const database = `test_ai_scans_${process.pid}_${Date.now()}`;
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

describe("AI scans migration", () => {
  let source: DataSource;

  const run = async (step: "up" | "down"): Promise<void> => {
    const runner = source.createQueryRunner();
    const order =
      step === "up" ? AI_SCAN_MIGRATIONS : [...AI_SCAN_MIGRATIONS].reverse();
    for (const Migration of order) await new Migration()[step](runner);
    await runner.release();
  };

  // Schema changes the entities still want on the AI scan tables after the migrations.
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
        .filter((q) => /"ai_scan(_\w+)?"/.test(q));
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

  it("builds the AI scan tables the entities describe", async () => {
    expect(await drift()).toEqual([]);
  }, 60000);

  it("reverts and applies again", async () => {
    await run("down");
    const tables = await source.query(
      `SELECT 1 FROM information_schema.tables WHERE table_name LIKE 'ai_scan%'`,
    );
    expect(tables).toHaveLength(0);
    await run("up");
    expect(await drift()).toEqual([]);
  }, 60000);
});
