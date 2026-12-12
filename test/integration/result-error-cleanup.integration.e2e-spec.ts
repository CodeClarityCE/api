import type { DataSource } from "typeorm";

import { isNoLockfileResult } from "../../src/codeclarity_modules/experiments/experiment-row-copy";
import {
  cleanResultErrors,
  type Queryable,
} from "../../src/codeclarity_modules/results/result-error-cleanup";
import { cleanResultErrorsOrWarn } from "../../src/scripts/backfill-vulnerability-instances";
import { CodeClarityLogger } from "../../src/services/logger.service";
import {
  closeScratchDatabase,
  openScratchDatabase,
} from "../utils/scratch-database";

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
    source = await openScratchDatabase("codeclarity_result_errors_it");
  }, 60000);

  afterAll(async () => {
    await closeScratchDatabase(source);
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

    await run();

    expect(isNoLockfileResult(await stored(id))).toBe(true);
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

    await expect(cleanResultErrors(failing, 4)).rejects.toThrow(
      "connection lost",
    );
    expect(await left()).toBe(25 - 8);

    expect(await cleanResultErrors(source, 4)).toEqual({
      batches: 7,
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
      error: "connection lost",
    });
  });
});
