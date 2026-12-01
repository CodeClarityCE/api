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

interface UpdateWorkspace {
  workspace: string;
  resolved_version: string;
  constraint: string | null;
  dev: boolean;
  change: string;
  command: string | null;
  manifest_edit: { file: string; text: string } | null;
}

interface AvailableUpdate {
  key: string;
  kind: string;
  target_kind: string;
  members: {
    package: string;
    ecosystem: string;
    resolved_versions: string[];
    target_version: string;
    published_on: string;
    jump: string;
  }[];
  eligible_on: string;
  project_count: number;
  projects: {
    project_id: string;
    project_name: string;
    workspaces: UpdateWorkspace[];
  }[];
}

const DAY = 24 * 60 * 60 * 1000;

describe("Available updates (e2e)", () => {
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
      email: "admin@updates.com",
      role: MemberRole.ADMIN,
    });
    seed = new VulnerabilityInstanceFixtures(user);
  });

  const updates = async (
    query = "",
    token = user.accessToken,
  ): Promise<{ statusCode: number; rows: AvailableUpdate[] }> => {
    const response = await testHelper.makeAuthenticatedRequest(
      "GET",
      `/org/${user.organization.id}/updates${query}`,
      token,
    );
    return {
      statusCode: response.statusCode,
      rows:
        (response.json() as { data?: { rows: AvailableUpdate[] } }).data
          ?.rows ?? [],
    };
  };

  // One analysed project declaring the given prod dependencies in its root workspace.
  const projectDeclaring = async (
    name: string,
    topLevel: string[],
    constraints: Record<string, string> = {},
  ): Promise<string> => {
    const projectId = await seed.project(name);
    await seed.analysis({
      projectId,
      workspaces: { ".": { findings: [], topLevel, constraints } },
    });
    return projectId;
  };

  // Each row as [package, target kind, target version].
  const targets = (rows: AvailableUpdate[]): string[][] =>
    rows.map((r) => [
      r.members[0]!.package,
      r.target_kind,
      r.members[0]!.target_version,
    ]);

  it("offers the newest eligible version in the resolved major and the newest overall in a later major", async () => {
    await projectDeclaring("api", ["lodash@4.17.15"]);
    await seed.store();
    await packages.publish({
      name: "lodash",
      versions: {
        "4.17.14": "40 days",
        "4.17.15": "30 days",
        "4.17.19": "20 days",
        "4.17.20": "10 days",
        // Too new under the default two days.
        "4.17.21": "1 day",
        "5.0.0": "5 days",
        "5.1.0-beta.1": "4 days",
        "not-a-version": "4 days",
        // No publish date: the minimum release age cannot apply.
        "5.2.0": null,
      },
    });

    const { statusCode, rows } = await updates();

    expect(statusCode).toBe(200);
    expect(targets(rows)).toEqual(
      expect.arrayContaining([
        ["lodash", "same_major", "4.17.20"],
        ["lodash", "latest", "5.0.0"],
      ]),
    );
    expect(rows).toHaveLength(2);
    const latest = rows.find((r) => r.target_kind === "latest")!;
    expect(latest.kind).toBe("package");
    expect(latest.members).toEqual([
      expect.objectContaining({
        package: "lodash",
        ecosystem: "npm",
        resolved_versions: ["4.17.15"],
        target_version: "5.0.0",
        jump: "major",
      }),
    ]);
    const published = Date.parse(latest.members[0]!.published_on);
    expect(Date.now() - published).toBeGreaterThan(5 * DAY - 60_000);
    expect(Date.parse(latest.eligible_on) - published).toBe(2 * DAY);
  });

  it("applies the organization's minimum release age", async () => {
    await projectDeclaring("api", ["express@4.18.0"]);
    await seed.store();
    await packages.publish({
      name: "express",
      versions: { "4.18.0": "60 days", "4.18.1": "4 days", "4.18.2": "1 day" },
    });
    const setAge = (days: number) =>
      testHelper
        .getDataSource()
        .query(
          `UPDATE organization SET minimum_release_age_days = $1 WHERE id = $2`,
          [days, user.organization.id],
        );

    expect(targets((await updates()).rows)).toEqual([
      ["express", "same_major", "4.18.1"],
    ]);
    await setAge(0);
    expect(targets((await updates()).rows)).toEqual([
      ["express", "same_major", "4.18.2"],
    ]);
    await setAge(5);
    expect((await updates()).rows).toEqual([]);
  });

  it("counts a 0.x minor bump as a major jump", async () => {
    await projectDeclaring("api", ["tiny@0.2.1"]);
    await seed.store();
    await packages.publish({
      name: "tiny",
      versions: { "0.2.1": "30 days", "0.2.5": "20 days", "0.3.0": "10 days" },
    });

    const { rows } = await updates();

    expect(targets(rows)).toEqual(
      expect.arrayContaining([
        ["tiny", "same_major", "0.2.5"],
        ["tiny", "latest", "0.3.0"],
      ]),
    );
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => [r.target_kind, r.members[0]!.jump]).sort()).toEqual(
      [
        ["latest", "major"],
        ["same_major", "patch"],
      ],
    );
  });

  it("reads Packagist versions, skipping branches and platform requirements", async () => {
    const projectId = await seed.project("shop");
    await seed.analysis({
      projectId,
      sbomPlugin: "php-sbom",
      workspaces: {
        ".": {
          findings: [],
          topLevel: ["monolog/monolog@2.9.1", "php@8.2.0"],
          constraints: { "monolog/monolog": "~2.9", php: ">=8.1" },
        },
      },
    });
    await seed.store();
    await packages.publish({
      name: "monolog/monolog",
      ecosystem: "packagist",
      versions: {
        "2.9.1": "90 days",
        "2.10.0": "20 days",
        "3.5.0": "10 days",
        "dev-main": "3 days",
      },
    });

    const { rows } = await updates();

    expect(targets(rows)).toEqual(
      expect.arrayContaining([
        ["monolog/monolog", "same_major", "2.10.0"],
        ["monolog/monolog", "latest", "3.5.0"],
      ]),
    );
    expect(rows).toHaveLength(2);
    const byKind = Object.fromEntries(
      rows.map((r) => [r.target_kind, r.projects[0]!.workspaces[0]!]),
    );
    expect(rows[0]!.members[0]!.ecosystem).toBe("packagist");
    // Composer's "~2.9" allows every later 2.x minor.
    expect(byKind["same_major"]).toMatchObject({
      change: "lockfile",
      command: "composer update monolog/monolog",
    });
    expect(byKind["latest"]).toMatchObject({
      change: "manifest",
      command: "composer require monolog/monolog:^3.5.0",
    });
  });

  it("keys rows across projects by package, target kind and target version", async () => {
    await projectDeclaring("web", ["lodash@4.17.19"]);
    await projectDeclaring("api", ["lodash@4.17.15"]);
    // Already on the target: nothing to offer.
    await projectDeclaring("docs", ["lodash@4.17.20"]);
    await seed.store();
    await packages.publish({
      name: "lodash",
      versions: {
        "4.17.15": "30 days",
        "4.17.19": "20 days",
        "4.17.20": "10 days",
      },
    });

    const { rows } = await updates();

    expect(targets(rows)).toEqual([["lodash", "same_major", "4.17.20"]]);
    const [row] = rows;
    expect(row!.project_count).toBe(2);
    expect(row!.projects.map((p) => p.project_name)).toEqual(["api", "web"]);
    expect(row!.members[0]!.resolved_versions).toEqual(["4.17.15", "4.17.19"]);
  });

  it("labels each workspace lockfile or manifest with the matching command", async () => {
    const projectId = await seed.project("monorepo");
    await seed.analysis({
      projectId,
      packageManager: "PNPM",
      workspaces: {
        ".": {
          findings: [],
          devTopLevel: ["vitest@1.2.0"],
          constraints: { vitest: "^1.0.0" },
        },
        "packages/app": {
          findings: [],
          topLevel: ["vitest@1.2.0"],
          constraints: { vitest: "1.2.0" },
        },
        "packages/lib": {
          findings: [],
          devTopLevel: ["vitest@1.1.0"],
          constraints: { vitest: "~1.1.0" },
        },
      },
    });
    await seed.store();
    await packages.publish({
      name: "vitest",
      versions: { "1.1.0": "60 days", "1.2.0": "30 days", "1.6.0": "10 days" },
    });

    const { rows } = await updates();

    expect(targets(rows)).toEqual([["vitest", "same_major", "1.6.0"]]);
    // A monorepo counts once, with one entry per workspace.
    expect(rows[0]!.project_count).toBe(1);
    expect(rows[0]!.projects).toHaveLength(1);
    expect(
      rows[0]!.projects[0]!.workspaces.map((w) => [
        w.workspace,
        w.dev,
        w.change,
        w.command,
      ]),
    ).toEqual([
      [".", true, "lockfile", "pnpm update vitest"],
      [
        "packages/app",
        false,
        "manifest",
        "pnpm add vitest@^1.6.0 --filter ./packages/app",
      ],
      [
        "packages/lib",
        true,
        "manifest",
        "pnpm add --save-dev vitest@^1.6.0 --filter ./packages/lib",
      ],
    ]);
  });

  it("builds npm commands in workspaces and leaves out workspace and path dependencies", async () => {
    const projectId = await seed.project("tools");
    await seed.analysis({
      projectId,
      workspaces: {
        "packages/cli": {
          findings: [],
          topLevel: ["chalk@5.0.0", "shared@1.0.0"],
          constraints: { chalk: "^5.0.0", shared: "workspace:*" },
        },
      },
    });
    await seed.store();
    await packages.publish({
      name: "chalk",
      versions: { "5.0.0": "90 days", "5.3.0": "10 days" },
    });
    await packages.publish({
      name: "shared",
      versions: { "1.0.0": "90 days", "1.1.0": "10 days" },
    });

    const { rows } = await updates();

    expect(targets(rows)).toEqual([["chalk", "same_major", "5.3.0"]]);
    expect(rows[0]!.projects[0]!.workspaces[0]!.command).toBe(
      "npm update chalk --workspace packages/cli",
    );
  });

  it("filters to one project and limits the rows", async () => {
    const api = await projectDeclaring("api", [
      "lodash@4.17.15",
      "chalk@5.0.0",
    ]);
    await projectDeclaring("web", ["express@4.18.0"]);
    await seed.store();
    await packages.publish({
      name: "lodash",
      versions: { "4.17.15": "90 days", "4.17.20": "10 days" },
    });
    await packages.publish({
      name: "chalk",
      versions: { "5.0.0": "90 days", "5.3.0": "20 days" },
    });
    await packages.publish({
      name: "express",
      versions: { "4.18.0": "90 days", "4.19.0": "5 days" },
    });

    // Newest eligibility date first.
    expect(targets((await updates()).rows).map((t) => t[0])).toEqual([
      "express",
      "lodash",
      "chalk",
    ]);
    expect(
      targets((await updates(`?project_id=${api}`)).rows).map((t) => t[0]),
    ).toEqual(["lodash", "chalk"]);
    expect(targets((await updates("?limit=1")).rows).map((t) => t[0])).toEqual([
      "express",
    ]);
  });

  it("lets any member read the list and refuses users outside the organization", async () => {
    const member = await testHelper.createTestUser({
      email: "member@updates.com",
      role: MemberRole.USER,
      organization: user.organization,
    });
    expect((await updates("", member.accessToken)).statusCode).toBe(200);

    const outsider = await testHelper.createTestUser({
      email: "outsider@updates.com",
      role: MemberRole.ADMIN,
      orgName: "Elsewhere",
    });
    expect((await updates("", outsider.accessToken)).statusCode).toBe(403);
  });
});
