import { readdirSync } from "fs";
import { join } from "path";
import { Client } from "pg";
import { DataSource, type MigrationInterface } from "typeorm";

import {
  openIntegrationSecret,
  sealIntegrationSecret,
} from "../../src/base_modules/secrets/integration-secrets";
import type { TicketIntegrationConfig } from "../../src/codeclarity_modules/tickets/ticket-integration-config.entity";
import { openConfig } from "../../src/codeclarity_modules/tickets/integrations/stored-config";

const connection = {
  host: process.env["TEST_PG_HOST"] ?? "localhost",
  port: parseInt(process.env["TEST_PG_PORT"] ?? "5432", 10),
  user: process.env["TEST_PG_USER"] ?? "postgres",
  password: process.env["TEST_PG_PASSWORD"] ?? "!ChangeMe!",
};
const MIGRATIONS_DIR = join(__dirname, "../../src/migrations/codeclarity");
const ROOT = join(__dirname, "../..");
const NAME = "EncryptIntegrationSecrets1797033601300";

// Made-up keys and values, built at run time so the secret scan does not mistake them for real ones.
const HEX_A = "00112233445566778899aabbccddeeff".repeat(2);
const HEX_B = "ffeeddccbbaa99887766554433221100".repeat(2);
const value = (name: string): string => `plain-${name}-value`;
const CLICKUP = {
  auth_method: "OAUTH",
  list_id: "l1",
  priority_mapping: { HIGH: 2 },
};

async function admin(sql: string): Promise<void> {
  const client = new Client({ ...connection, database: "postgres" });
  await client.connect();
  await client.query(sql);
  await client.end();
}

// Every codeclarity migration class, oldest first.
const MIGRATIONS = readdirSync(MIGRATIONS_DIR)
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
const BEFORE = MIGRATIONS.slice(
  0,
  MIGRATIONS.findIndex((migration) => migration.name === NAME),
);
const WITH = MIGRATIONS.slice(0, BEFORE.length + 1);

describe("Encrypt integration secrets migration", () => {
  let database: string;
  let source: DataSource;
  const savedKey = process.env["SECRETS_ENCRYPTION_KEY"];

  const open = async (
    migrations: (new () => MigrationInterface)[],
  ): Promise<void> => {
    if (source?.isInitialized) await source.destroy();
    source = new DataSource({
      type: "postgres",
      host: connection.host,
      port: connection.port,
      username: connection.user,
      password: connection.password,
      database,
      migrations,
      extra: { max: 1 },
    });
    await source.initialize();
  };

  // As the migrate job does: every pending migration, in one transaction.
  const migrate = async (): Promise<string[]> => {
    await open(WITH);
    return (await source.runMigrations()).map((migration) => migration.name);
  };

  const columns = async (table: string): Promise<string[]> =>
    (
      await source.query(
        `SELECT column_name FROM information_schema.columns WHERE table_name = $1`,
        [table],
      )
    ).map((row: { column_name: string }) => row.column_name);

  const addIntegration = async (
    access: string,
    refresh: string | null = null,
  ): Promise<string> => {
    const [row] = await source.query(
      `INSERT INTO "integration" ("integration_type", "integration_provider", "access_token", "refresh_token", "invalid", "service_domain", "added_on")
       VALUES ('VCS', 'GITHUB', $1, $2, false, 'github.com', now()) RETURNING "id"`,
      [access, refresh],
    );
    return row.id;
  };

  const addTicketConfig = async (
    provider: string,
    config: unknown,
  ): Promise<string> => {
    const [row] = await source.query(
      `INSERT INTO "ticket_integration_config" ("provider", "config", "created_on")
       VALUES ($1, $2, now()) RETURNING "id"`,
      [provider, JSON.stringify(config)],
    );
    return row.id;
  };

  // Every row of both tables as text, to compare or search.
  const contents = async (): Promise<string> =>
    JSON.stringify([
      await source.query(
        `SELECT i::text AS row FROM "integration" i ORDER BY id`,
      ),
      await source.query(
        `SELECT c::text AS row FROM "ticket_integration_config" c ORDER BY id`,
      ),
    ]);

  // The bytes of a table's file, dropped columns and old row versions included.
  const onDisk = async (table: string): Promise<string> => {
    await source.query("CHECKPOINT");
    const [{ file }] = await source.query(
      `SELECT pg_read_binary_file(pg_relation_filepath($1::regclass)) AS file`,
      [table],
    );
    return (file as Buffer).toString("latin1");
  };

  beforeEach(async () => {
    process.env["SECRETS_ENCRYPTION_KEY"] = HEX_A;
    database = `test_encrypt_secrets_${process.pid}_${Date.now()}`;
    await admin(`CREATE DATABASE ${database}`);
    await open(BEFORE);
    await source.runMigrations();
  }, 60000);

  afterEach(async () => {
    if (savedKey === undefined) delete process.env["SECRETS_ENCRYPTION_KEY"];
    else process.env["SECRETS_ENCRYPTION_KEY"] = savedKey;
    await source.destroy();
    await admin(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
  });

  it("encrypts every secret so the API opens it, and keeps the settings", async () => {
    const github = await addIntegration(value("access"), value("refresh"));
    const gitlab = await addIntegration(value("gitlab"));
    const clickup = await addTicketConfig("CLICKUP", {
      ...CLICKUP,
      api_key: "",
      access_token: value("clickup-access"),
      refresh_token: value("clickup-refresh"),
    });
    const jira = await addTicketConfig("JIRA", {
      domain: "acme",
      api_token: value("jira"),
    });
    const linear = await addTicketConfig("LINEAR", {
      team_id: "t1",
      api_key: value("linear"),
    });
    expect(await onDisk("integration")).toContain(value("access"));

    expect(await migrate()).toEqual([NAME]);

    expect(await contents()).not.toContain("plain-");
    expect(await onDisk("integration")).not.toContain("plain-");
    expect(await onDisk("ticket_integration_config")).not.toContain("plain-");
    const rows = await source.query(
      `SELECT id, access_token_encrypted, refresh_token_encrypted FROM "integration"`,
    );
    const opened = (id: string, field: "access_token" | "refresh_token") => {
      const sealed = rows.find((row: { id: string }) => row.id === id)[
        `${field}_encrypted`
      ];
      return sealed === null
        ? null
        : openIntegrationSecret(sealed, {
            table: "integration",
            field,
            rowId: id,
          });
    };
    expect(opened(github, "access_token")).toBe(value("access"));
    expect(opened(github, "refresh_token")).toBe(value("refresh"));
    expect(opened(gitlab, "access_token")).toBe(value("gitlab"));
    expect(opened(gitlab, "refresh_token")).toBeNull();

    const configs = (await source.query(
      `SELECT id, settings, secrets FROM "ticket_integration_config"`,
    )) as TicketIntegrationConfig[];
    const config = (id: string) =>
      openConfig(configs.find((row) => row.id === id)!);
    expect(config(clickup)).toEqual({
      ...CLICKUP,
      access_token: value("clickup-access"),
      refresh_token: value("clickup-refresh"),
    });
    expect(config(jira)).toEqual({ domain: "acme", api_token: value("jira") });
    expect(config(linear)).toEqual({ team_id: "t1", api_key: value("linear") });
  }, 60000);

  it.each([
    ["no key", undefined, "SECRETS_ENCRYPTION_KEY is not set"],
    ["a malformed key", "abc", "64 hex characters"],
  ])(
    "stops with %s and changes nothing when there are values to encrypt",
    async (_what, key, reason) => {
      await addIntegration(value("access"));
      await addTicketConfig("LINEAR", { api_key: value("linear") });
      const before = await contents();
      if (key === undefined) delete process.env["SECRETS_ENCRYPTION_KEY"];
      else process.env["SECRETS_ENCRYPTION_KEY"] = key;

      const failure = await migrate().then(
        () => undefined,
        (error: Error) => error,
      );

      expect(failure?.message).toContain(
        "2 integration secrets must be encrypted",
      );
      expect(failure?.message).toContain(reason);
      expect(failure?.message).not.toContain("plain-");
      expect(await contents()).toBe(before);
      expect(await columns("integration")).toContain("access_token");

      // With the key, the same run then works.
      process.env["SECRETS_ENCRYPTION_KEY"] = HEX_A;
      expect(await migrate()).toEqual([NAME]);
    },
    60000,
  );

  it("stops and changes nothing when a secret does not read back", async () => {
    const id = await addIntegration(value("access"), value("refresh"));
    const before = await contents();
    // Loses the sealed refresh token as it is written, which no column constraint notices.
    await source.query(
      `CREATE FUNCTION lose_refresh() RETURNS trigger LANGUAGE plpgsql AS
       $$ BEGIN NEW.refresh_token_encrypted := NULL; RETURN NEW; END $$`,
    );
    await source.query(
      `CREATE TRIGGER lose_refresh BEFORE UPDATE ON "integration" FOR EACH ROW EXECUTE FUNCTION lose_refresh()`,
    );

    await expect(migrate()).rejects.toThrow(
      `do not read back (integration.refresh_token:${id}). Nothing was changed.`,
    );

    expect(await contents()).toBe(before);
  }, 60000);

  it.each([
    ["a string", value("scalar")],
    ["null", null],
    ["an array", [value("array")]],
  ])(
    "stops and names the row when a ticket config is %s",
    async (_what, config) => {
      const id = await addTicketConfig("LINEAR", config);
      const before = await contents();

      const failure = await migrate().then(
        () => undefined,
        (error: Error) => error,
      );

      expect(failure?.message).toContain("not a JSON object");
      expect(failure?.message).toContain(id);
      expect(failure?.message).not.toContain("plain-");
      expect(await contents()).toBe(before);
    },
    60000,
  );

  it("needs no key for an empty database or for settings alone", async () => {
    delete process.env["SECRETS_ENCRYPTION_KEY"];
    await addTicketConfig("CLICKUP", CLICKUP);

    expect(await migrate()).toEqual([NAME]);

    expect(
      await source.query(
        `SELECT settings, secrets FROM "ticket_integration_config"`,
      ),
    ).toEqual([{ settings: CLICKUP, secrets: {} }]);
  }, 60000);

  it("encrypts once: a second run changes nothing", async () => {
    await addIntegration(value("access"));
    await migrate();
    const after = await contents();

    expect(await migrate()).toEqual([]);

    expect(await contents()).toBe(after);
  }, 60000);

  it("reverts to the plain values with the same key only", async () => {
    await addIntegration(value("access"), value("refresh"));
    await addTicketConfig("LINEAR", {
      team_id: "t1",
      api_key: value("linear"),
    });
    const plain = async (): Promise<unknown> => [
      await source.query(`SELECT access_token, refresh_token FROM integration`),
      await source.query(`SELECT config FROM ticket_integration_config`),
    ];
    const before = await plain();
    await migrate();
    const encrypted = await contents();

    process.env["SECRETS_ENCRYPTION_KEY"] = HEX_B;
    await expect(source.undoLastMigration()).rejects.toThrow(
      "not the configured key",
    );
    expect(await contents()).toBe(encrypted);

    process.env["SECRETS_ENCRYPTION_KEY"] = HEX_A;
    await source.undoLastMigration();
    expect(await plain()).toEqual(before);
    expect(await migrate()).toEqual([NAME]);
  }, 60000);

  it("does not revert a token longer than the old column", async () => {
    const id = await addIntegration(value("access"));
    await migrate();
    const replaceToken = (token: string): Promise<unknown> =>
      source.query(
        `UPDATE "integration" SET access_token_encrypted = $1 WHERE id = $2`,
        [
          sealIntegrationSecret(token, {
            table: "integration",
            field: "access_token",
            rowId: id,
          }),
          id,
        ],
      );
    await replaceToken("x".repeat(101));
    const encrypted = await contents();

    const failure = await source.undoLastMigration().then(
      () => undefined,
      (error: Error) => error,
    );

    expect(failure?.message).toContain(`integration.access_token:${id}`);
    expect(failure?.message).toContain("longer than 100 characters");
    expect(failure?.message).not.toContain("xxx");
    expect(await contents()).toBe(encrypted);

    // 100 characters still fit, counted as Postgres does.
    await replaceToken("\u{1F511}".repeat(100));
    await source.undoLastMigration();
    expect(await source.query(`SELECT access_token FROM integration`)).toEqual([
      { access_token: "\u{1F511}".repeat(100) },
    ]);
  }, 60000);

  it("builds the tables the entities describe", async () => {
    await open(MIGRATIONS);
    await source.runMigrations();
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
      expect(
        log.upQueries
          .map((q) => q.query)
          .filter((q) =>
            /^ALTER TABLE "(ticket_integration_config|integration)"/.test(q),
          ),
      ).toEqual([]);
    } finally {
      await entities.destroy();
    }
  }, 60000);
});
