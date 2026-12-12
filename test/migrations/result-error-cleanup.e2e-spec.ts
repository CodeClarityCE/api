import { readdirSync } from "fs";
import { join } from "path";
import { Client } from "pg";
import { DataSource, type MigrationInterface } from "typeorm";

import { isNoLockfileResult } from "../../src/codeclarity_modules/experiments/experiment-row-copy";
import {
  batchQuery,
  cleanResultErrors,
  type Queryable,
} from "../../src/codeclarity_modules/results/result-error-cleanup";
import { IndexResultErrorLists1797033601400 as IndexMigration } from "../../src/migrations/codeclarity/1797033601400-IndexResultErrorLists";
import { cleanResultErrorsOrWarn } from "../../src/scripts/backfill-vulnerability-instances";
import { CodeClarityLogger } from "../../src/services/logger.service";

const connection = {
  host: process.env["TEST_PG_HOST"] ?? "localhost",
  port: parseInt(process.env["TEST_PG_PORT"] ?? "5432", 10),
  user: process.env["TEST_PG_USER"] ?? "postgres",
  password: process.env["TEST_PG_PASSWORD"] ?? "!ChangeMe!",
};
const database = `test_result_error_cleanup_${process.pid}_${Date.now()}`;
const MIGRATIONS_DIR = join(__dirname, "../../src/migrations/codeclarity");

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

const error = (text: string) => ({
  public_error: { description: `public ${text}`, key: "GenericException" },
  private_error: { description: text, key: "GenericException" },
});

const output = (status: string, errors: unknown, key = "analysis_info") => ({
  workspaces: {},
  [key]: { status, errors },
});

describe("Result error clean-up (e2e)", () => {
  let source: DataSource;

  const insert = async (plugin: string, result: unknown): Promise<string> => {
    const rows = await source.query<{ id: string }[]>(
      `INSERT INTO result (result, plugin) VALUES ($1, $2) RETURNING id`,
      [JSON.stringify(result), plugin],
    );
    return rows[0]!.id;
  };

  const stored = async (id: string): Promise<Record<string, unknown>> => {
    const rows = await source.query<{ result: Record<string, unknown> }[]>(
      `SELECT result FROM result WHERE id = $1`,
      [id],
    );
    return rows[0]!.result;
  };

  const all = async (): Promise<unknown> =>
    source.query(`SELECT id, result FROM result ORDER BY id`);

  const run = () => cleanResultErrors(source);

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

  afterEach(() => {
    jest.restoreAllMocks();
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

    const done = await run();

    expect(done.cleaned).toBe(0);
    expect(await all()).toEqual(before);
  });

  it("changes nothing when it runs again", async () => {
    await insert("js-sbom", output("failure", [error("a"), error("own")]));
    await insert("vuln-finder", output("success", [error("a")]));
    await insert("codeql", output("failure", [error("a"), error("own")]));
    expect((await run()).cleaned).toBe(3);
    const once = await all();

    expect((await run()).cleaned).toBe(0);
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
    // The SBOM boilerplate's failure output holds one error under the camelCase key
    const unanalyzable = await insert(
      "js-sbom",
      output(
        "failure",
        [error("project at /p cannot be analyzed by JavaScript analyzer")],
        "analysisInfo",
      ),
    );

    await run();

    expect(isNoLockfileResult(await stored(id))).toBe(true);
    expect(isNoLockfileResult(await stored(unanalyzable))).toBe(true);
  });

  // The plan of a batch query, with sequential scans off so a matching index is used.
  const plan = async (): Promise<string> => {
    const runner = source.createQueryRunner();
    try {
      await runner.startTransaction();
      await runner.query(`SET LOCAL enable_seqscan = off`);
      const sql = batchQuery(true)
        .replace("$1", "200")
        .replace("$2", "'00000000-0000-0000-0000-000000000000'");
      const rows = (await runner.query(`EXPLAIN ${sql}`)) as {
        "QUERY PLAN": string;
      }[];
      return rows.map((row) => row["QUERY PLAN"]).join("\n");
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
    }
  };

  it("picks the rows from the partial index of the migration", async () => {
    expect(await plan()).toContain("idx_result_error_lists");
  });

  it("indexes exactly the rows that need cleaning", async () => {
    await insert("js-sbom", output("failure", [error("a"), error("own")]));
    await insert("vuln-finder", output("success", [error("a")]));
    await insert("js-sbom", output("failure", [error("own")]));
    await insert("js-sbom", output("success", null));
    const indexed = async (): Promise<number> => {
      await source.query(`SET enable_seqscan = off`);
      try {
        const rows = await source.query<{ n: number }[]>(
          `SELECT count(*)::int AS n FROM (${batchQuery(false).replace("$1", "100")}) b`,
        );
        return rows[0]!.n;
      } finally {
        await source.query(`RESET enable_seqscan`);
      }
    };

    expect(await indexed()).toBe(2);
    await run();
    expect(await indexed()).toBe(0);
  });

  it("drops and builds the index again", async () => {
    // The pool has one connection, so every query here goes through the runner
    const runner = source.createQueryRunner();
    const indexes = async (): Promise<unknown> =>
      runner.query(
        `SELECT indexname FROM pg_indexes WHERE indexname = 'idx_result_error_lists'`,
      );
    try {
      await new IndexMigration().down(runner);
      expect(await indexes()).toEqual([]);
      await new IndexMigration().up(runner);
      expect(await indexes()).toEqual([
        { indexname: "idx_result_error_lists" },
      ]);
    } finally {
      await runner.release();
    }
  });

  const unclean = async (count: number): Promise<void> => {
    for (let i = 0; i < count; i++) {
      await insert("vuln-finder", output("success", [error(`e${i}`)]));
    }
  };

  const left = async (): Promise<number> => {
    const rows = await source.query<{ n: number }[]>(
      `SELECT count(*)::int AS n FROM result WHERE result -> 'analysis_info' -> 'errors' <> 'null'::jsonb`,
    );
    return rows[0]!.n;
  };

  it("cleans every row across several batches", async () => {
    await unclean(25);

    expect(await cleanResultErrors(source, 4)).toEqual({
      batches: 7,
      cleaned: 25,
    });
    expect(await left()).toBe(0);
  });

  it("keeps the batches done before a stop and finishes on the next run", async () => {
    await unclean(25);
    let calls = 0;
    const failing: Queryable = {
      query: (sql, parameters) => {
        calls += 1;
        if (calls === 3) return Promise.reject(new Error("connection lost"));
        return source.query(sql, parameters);
      },
    };

    await expect(cleanResultErrors(failing, 4)).rejects.toMatchObject({
      batches: 2,
      lastId: expect.any(String) as unknown,
    });
    expect(await left()).toBe(25 - 8);

    expect(await cleanResultErrors(source, 4)).toEqual({
      batches: 5,
      cleaned: 17,
    });
    expect(await left()).toBe(0);
  });

  it("logs a warning instead of failing the job", async () => {
    const warn = jest
      .spyOn(CodeClarityLogger.prototype, "warn")
      .mockImplementation(() => undefined);

    await expect(
      cleanResultErrorsOrWarn({
        query: () => Promise.reject(new Error("connection lost")),
      }),
    ).resolves.toBeUndefined();

    expect(warn).toHaveBeenCalledWith("Result error lists were not cleaned", {
      batches: 0,
      lastId: null,
      reason: "Error",
    });
  });
});
