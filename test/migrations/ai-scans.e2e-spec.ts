import { readdirSync } from "fs";
import { join } from "path";
import { Client } from "pg";
import { DataSource, type MigrationInterface } from "typeorm";

import { AddAiScans1797033600000 } from "../../src/migrations/codeclarity/1797033600000-AddAiScans";
import { AddAiScanFindingReviews1797033600100 } from "../../src/migrations/codeclarity/1797033600100-AddAiScanFindingReviews";
import { AddAiScanEndpoints1797033600300 } from "../../src/migrations/codeclarity/1797033600300-AddAiScanEndpoints";
import { AddAnthropicAiScanEndpoints1797033600400 } from "../../src/migrations/codeclarity/1797033600400-AddAnthropicAiScanEndpoints";
import { AddAiScanEndpointConsent1797033600500 } from "../../src/migrations/codeclarity/1797033600500-AddAiScanEndpointConsent";
import { AddAiScanRecordDeletedAt1797033600600 } from "../../src/migrations/codeclarity/1797033600600-AddAiScanRecordDeletedAt";
import { AddAiScanPipeline1797033600700 } from "../../src/migrations/codeclarity/1797033600700-AddAiScanPipeline";
import { AddAiScanRecovery1797033600800 } from "../../src/migrations/codeclarity/1797033600800-AddAiScanRecovery";
import { AddAiScanHypothesisSkip1797033600900 } from "../../src/migrations/codeclarity/1797033600900-AddAiScanHypothesisSkip";
import { AddAiScanFindingTicket1797033601000 } from "../../src/migrations/codeclarity/1797033601000-AddAiScanFindingTicket";

// The AI scan migrations, oldest first.
const AI_SCAN_MIGRATIONS = [
  AddAiScans1797033600000,
  AddAiScanFindingReviews1797033600100,
  AddAiScanEndpoints1797033600300,
  AddAnthropicAiScanEndpoints1797033600400,
  AddAiScanEndpointConsent1797033600500,
  AddAiScanRecordDeletedAt1797033600600,
  AddAiScanPipeline1797033600700,
  AddAiScanRecovery1797033600800,
  AddAiScanHypothesisSkip1797033600900,
  AddAiScanFindingTicket1797033601000,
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
