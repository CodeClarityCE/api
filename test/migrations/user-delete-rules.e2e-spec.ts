import { readdirSync } from "fs";
import { join } from "path";
import { Client } from "pg";
import { DataSource, type MigrationInterface } from "typeorm";

import { UserDeleteRules1797033601600 as Migration } from "../../src/migrations/codeclarity/1797033601600-UserDeleteRules";

const connection = {
  host: process.env["TEST_PG_HOST"] ?? "localhost",
  port: parseInt(process.env["TEST_PG_PORT"] ?? "5432", 10),
  user: process.env["TEST_PG_USER"] ?? "postgres",
  password: process.env["TEST_PG_PASSWORD"] ?? "!ChangeMe!",
};
const database = `test_user_delete_rules_${process.pid}_${Date.now()}`;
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

describe("User delete rules migration", () => {
  let source: DataSource;

  const run = async (step: "up" | "down"): Promise<void> => {
    const runner = source.createQueryRunner();
    await new Migration()[step](runner);
    await runner.release();
  };

  // The delete rule of every foreign key to "user", by table and column.
  const rules = async (): Promise<Record<string, string>> => {
    const rows: { fk: string; rule: string }[] = await source.query(
      `SELECT c.conrelid::regclass::text || '.' || a.attname AS fk, c.confdeltype AS rule
       FROM pg_constraint c
       JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
       WHERE c.contype = 'f' AND c.confrelid = '"user"'::regclass`,
    );
    return Object.fromEntries(rows.map((r) => [r.fk, r.rule]));
  };

  // Foreign key changes the entities still want on a user column after the migrations.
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
        .filter((q) => /REFERENCES "user"/.test(q));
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

  it("leaves no foreign key to a user without a delete rule", async () => {
    const noRule = Object.entries(await rules())
      .filter(([, rule]) => rule === "a")
      .map(([fk]) => fk);
    expect(noRule).toEqual([]);
  });

  it("gives the user columns the delete rules the entities describe", async () => {
    expect(await drift()).toEqual([]);
  }, 60000);

  it("reverts and applies again", async () => {
    const applied = await rules();
    await run("down");
    const reverted = await rules();
    expect(reverted["organization.createdById"]).toBe("a");
    expect(reverted["email.userId"]).toBe("a");
    await run("up");
    expect(await rules()).toEqual(applied);
  }, 60000);
});
