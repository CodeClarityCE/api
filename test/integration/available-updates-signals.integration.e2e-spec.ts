import { DataSource } from "typeorm";

import { MemberRole } from "../../src/base_modules/organizations/memberships/orgMembership.types";
import { testHelper, type TestUser } from "../utils/integration-test-helper";
import { KnowledgePackageFixtures } from "../utils/knowledge-package-fixtures";
import {
  createRunDatabase,
  dropRunDatabase,
  runDatabaseName,
} from "../utils/run-database";
import { VulnerabilityInstanceFixtures } from "../utils/vulnerability-instance-fixtures";

interface AvailableUpdate {
  key: string;
  target_kind: string;
  members: { package: string; target_version: string }[];
  eligible_on: string;
  is_new: boolean;
  done_count: number;
  total_count: number;
  projects: { project_id: string; project_name: string; stale: boolean }[];
}

interface UpdatesList {
  rows: AvailableUpdate[];
  versions_as_of: string | null;
}

const HOUR = 60 * 60 * 1000;

describe("Available updates: done counts, stale projects, new rows and versions as of (e2e)", () => {
  let user: TestUser;
  let seed: VulnerabilityInstanceFixtures;
  let packages: KnowledgePackageFixtures;
  let knowledge: DataSource;
  const knowledgeDb = runDatabaseName("knowledge");

  beforeAll(async () => {
    await createRunDatabase(knowledgeDb);
    knowledge = new DataSource({
      type: "postgres",
      host: process.env["PG_DB_HOST"] ?? "localhost",
      port: Number(process.env["PG_DB_PORT"] ?? 5432),
      username: process.env["PG_DB_USER"] ?? "postgres",
      password: process.env["PG_DB_PASSWORD"] ?? "",
      database: knowledgeDb,
      entities: ["src/codeclarity_modules/knowledge/**/*.entity.ts"],
      synchronize: true,
      extra: { max: 2 },
    });
    await knowledge.initialize();
    packages = new KnowledgePackageFixtures(knowledge);
    process.env["KNOWLEDGE_TEST_DB_NAME"] = knowledgeDb;
    await testHelper.setupTestApp();
  });

  afterAll(async () => {
    await testHelper.teardownTestApp();
    delete process.env["KNOWLEDGE_TEST_DB_NAME"];
    if (knowledge?.isInitialized) await knowledge.destroy();
    await dropRunDatabase(knowledgeDb);
  });

  beforeEach(async () => {
    await testHelper.cleanDatabase();
    await packages.clear();
    user = await testHelper.createTestUser({
      email: "admin@update-signals.com",
      role: MemberRole.ADMIN,
    });
    seed = new VulnerabilityInstanceFixtures(user);
  });

  const updates = async (query = ""): Promise<UpdatesList> => {
    const response = await testHelper.makeAuthenticatedRequest(
      "GET",
      `/org/${user.organization.id}/updates${query}`,
      user.accessToken,
    );
    expect(response.statusCode).toBe(200);
    return (response.json() as { data: UpdatesList }).data;
  };

  // An analysis of the project declaring the given prod dependencies in its root workspace.
  const analysed = (
    projectId: string,
    topLevel: string[],
    age = "1 hour",
  ): Promise<string> =>
    seed.analysis({
      projectId,
      age,
      workspaces: { ".": { findings: [], topLevel } },
    });

  const row = (list: UpdatesList, pkg: string): AvailableUpdate => {
    const found = list.rows.find((r) => r.members[0]!.package === pkg);
    expect(found).toBeDefined();
    return found!;
  };

  it("counts the projects declaring the package that already resolve the target or later", async () => {
    const api = await seed.project("api");
    await analysed(api, ["lodash@4.17.15"], "1 day");
    const web = await seed.project("web");
    await analysed(web, ["lodash@4.17.19"]);
    // Already on the target, and past it.
    await analysed(await seed.project("docs"), ["lodash@4.17.20"]);
    await analysed(await seed.project("blog"), ["lodash@4.17.21"]);
    await seed.store();
    await packages.publish({
      name: "lodash",
      versions: {
        "4.17.15": "40 days",
        "4.17.19": "30 days",
        "4.17.20": "20 days",
        "4.17.21": "1 day",
      },
    });

    let lodash = row(await updates(), "lodash");
    expect(lodash.members[0]!.target_version).toBe("4.17.20");
    expect([lodash.done_count, lodash.total_count]).toEqual([2, 4]);
    expect(lodash.projects.map((p) => p.project_name)).toEqual(["api", "web"]);

    // A new current analysis resolving the target takes the project off the row.
    await analysed(api, ["lodash@4.17.20"]);
    await seed.store();

    lodash = row(await updates(), "lodash");
    expect([lodash.done_count, lodash.total_count]).toEqual([3, 4]);
    expect(lodash.projects.map((p) => p.project_name)).toEqual(["web"]);
  });

  it("counts a monorepo as done only once every workspace resolves the target", async () => {
    const mono = await seed.project("mono");
    await seed.analysis({
      projectId: mono,
      workspaces: {
        ".": { findings: [], topLevel: ["chalk@5.3.0"] },
        "packages/cli": { findings: [], topLevel: ["chalk@5.0.0"] },
      },
    });
    await analysed(await seed.project("tools"), ["chalk@5.3.0"]);
    await seed.store();
    await packages.publish({
      name: "chalk",
      versions: { "5.0.0": "90 days", "5.3.0": "10 days" },
    });

    const chalk = row(await updates(), "chalk");
    expect([chalk.done_count, chalk.total_count]).toEqual([1, 2]);
  });

  it("flags projects whose current analysis is older than the freshness threshold", async () => {
    await testHelper
      .getDataSource()
      .query(
        `UPDATE organization SET freshness_threshold_days = 7 WHERE id = $1`,
        [user.organization.id],
      );
    await analysed(
      await seed.project("fresh"),
      ["express@4.18.0"],
      "6 days 23 hours",
    );
    await analysed(
      await seed.project("stale"),
      ["express@4.18.0"],
      "7 days 1 minute",
    );
    await seed.store();
    await packages.publish({
      name: "express",
      versions: { "4.18.0": "90 days", "4.19.0": "10 days" },
    });

    const express = row(await updates(), "express");
    expect(express.projects.map((p) => [p.project_name, p.stale])).toEqual([
      ["fresh", false],
      ["stale", true],
    ]);
  });

  it("marks rows eligible in the last 24 hours as new, newest eligibility first", async () => {
    await analysed(await seed.project("api"), [
      "lodash@4.17.15",
      "chalk@5.0.0",
      "express@4.18.0",
    ]);
    await seed.store();
    // Eligible two days after publishing: 23 hours ago, 25 hours ago and 5 days ago.
    await packages.publish({
      name: "lodash",
      versions: { "4.17.15": "90 days", "4.17.20": "3 days 1 hour" },
    });
    await packages.publish({
      name: "chalk",
      versions: { "5.0.0": "90 days", "5.3.0": "2 days 23 hours" },
    });
    await packages.publish({
      name: "express",
      versions: { "4.18.0": "90 days", "4.19.0": "7 days" },
    });

    const { rows } = await updates();

    expect(rows.map((r) => [r.members[0]!.package, r.is_new])).toEqual([
      ["chalk", true],
      ["lodash", false],
      ["express", false],
    ]);
    const eligible = rows.map((r) => Date.parse(r.eligible_on));
    expect(Date.now() - eligible[0]!).toBeLessThan(24 * HOUR);
    expect(Date.now() - eligible[1]!).toBeGreaterThan(24 * HOUR);
  });

  it("says when the versions it read were last fetched from the registry", async () => {
    await analysed(await seed.project("api"), [
      "lodash@4.17.15",
      "chalk@5.0.0",
    ]);
    await analysed(await seed.project("web"), ["express@4.18.0"]);
    await seed.store();
    await packages.publish({
      name: "lodash",
      versions: { "4.17.15": "90 days", "4.17.20": "10 days" },
      fetchedAge: "3 hours",
    });
    await packages.publish({
      name: "chalk",
      versions: { "5.0.0": "90 days" },
      fetchedAge: "30 hours",
    });
    await packages.publish({
      name: "express",
      versions: { "4.18.0": "90 days" },
      fetchedAge: "5 days",
    });
    // Not declared by any project: not read.
    await packages.publish({
      name: "left-pad",
      versions: { "1.0.0": "90 days" },
      fetchedAge: "40 days",
    });

    const asOf = (list: UpdatesList): number =>
      (Date.now() - Date.parse(list.versions_as_of!)) / HOUR;

    // The oldest fetch among the packages read, even one with no update.
    expect(asOf(await updates())).toBeCloseTo(120, 0);
    const [api] = (await updates()).rows[0]!.projects;
    expect(asOf(await updates(`?project_id=${api!.project_id}`))).toBeCloseTo(
      30,
      0,
    );
  });

  it("has no versions-as-of date when no package was read", async () => {
    expect(await updates()).toEqual({
      rows: [],
      versions_as_of: null,
      too_new_count: 0,
      too_new_eligible_on: null,
    });
  });
});
