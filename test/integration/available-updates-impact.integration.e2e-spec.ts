import { DataSource } from "typeorm";

import { MemberRole } from "../../src/base_modules/organizations/memberships/orgMembership.types";
import { testHelper, type TestUser } from "../utils/integration-test-helper";
import { KnowledgePackageFixtures } from "../utils/knowledge-package-fixtures";
import {
  createRunDatabase,
  dropRunDatabase,
  runDatabaseName,
} from "../utils/run-database";
import {
  type FindingFixture,
  VulnerabilityInstanceFixtures,
} from "../utils/vulnerability-instance-fixtures";

interface ImpactRow {
  target_kind: string;
  members: {
    package: string;
    target_version: string;
    changelog_url: string | null;
    new_dependencies: string[];
  }[];
  impact: string;
  impact_reasons: string[];
  resolved_vulnerability_count: number;
  resolved_vulnerability_id: string | null;
}

// A finding of `pkg@version` that `fixed` resolves; 9.8 is critical, 7.5 high.
const finding = (
  id: string,
  pkg: string,
  version: string,
  fixed: string,
  score: number,
): FindingFixture => ({
  id,
  dependency: pkg,
  version,
  score,
  ranges: [{ source: "OSV", fixed }],
});

describe("Available updates impact (e2e)", () => {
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
    await knowledge.query("TRUNCATE package_vulnerability, osv CASCADE");
    user = await testHelper.createTestUser({
      email: "admin@updates-impact.com",
      role: MemberRole.ADMIN,
    });
    seed = new VulnerabilityInstanceFixtures(user);
  });

  const rows = async (): Promise<ImpactRow[]> => {
    const response = await testHelper.makeAuthenticatedRequest(
      "GET",
      `/org/${user.organization.id}/updates`,
      user.accessToken,
    );
    expect(response.statusCode).toBe(200);
    return (response.json() as { data: { rows: ImpactRow[] } }).data.rows;
  };

  // The row updating `name` to `version`.
  const rowOf = async (name: string, version: string): Promise<ImpactRow> => {
    const row = (await rows()).find(
      (r) =>
        r.members[0]!.package === name &&
        r.members[0]!.target_version === version,
    );
    if (!row) throw new Error(`no row for ${name}@${version}`);
    return row;
  };

  // One analysed project with these prod and dev dependencies in its root workspace.
  const projectDeclaring = async (
    name: string,
    prod: string[],
    dev: string[] = [],
  ): Promise<string> => {
    const projectId = await seed.project(name);
    await seed.analysis({
      projectId,
      workspaces: {
        ".": { findings: [], topLevel: prod, devTopLevel: dev },
      },
    });
    return projectId;
  };

  // An OSV advisory affecting `name` before `fixed`, linked to the package.
  const advisory = async (
    id: string,
    name: string,
    ecosystem: "npm" | "packagist",
    fixed: string,
    options: { retired?: boolean } = {},
  ): Promise<void> => {
    const affected = [
      {
        package: {
          name,
          ecosystem: ecosystem === "npm" ? "npm" : "Packagist",
        },
        ranges: [
          {
            type: "SEMVER",
            events: [{ introduced: "0" }, { fixed }],
          },
        ],
      },
    ];
    const [{ uuid }] = await knowledge.query<[{ uuid: string }]>(
      `INSERT INTO osv (osv_id, affected, retired_at)
       VALUES ($1, $2, CASE WHEN $3 THEN now() END) RETURNING id AS uuid`,
      [id, JSON.stringify(affected), options.retired ?? false],
    );
    await knowledge.query(
      `INSERT INTO package_vulnerability (package_name, package_ecosystem, osv_id)
       VALUES ($1, $2, $3)`,
      [name, ecosystem, uuid],
    );
  };

  const levelOf = (row: ImpactRow): [string, string[]] => [
    row.impact,
    row.impact_reasons,
  ];

  it("rates a prod patch jump with no other signal low", async () => {
    await projectDeclaring("api", ["lodash@4.17.15"]);
    await seed.store();
    await packages.publish({
      name: "lodash",
      versions: { "4.17.15": "30 days", "4.17.20": "10 days" },
    });

    expect(levelOf(await rowOf("lodash", "4.17.20"))).toEqual([
      "low",
      ["patch_jump"],
    ]);
  });

  it("rates a dev-only update low whatever its jump", async () => {
    await projectDeclaring("api", [], ["jest@29.7.0"]);
    await seed.store();
    await packages.publish({
      name: "jest",
      versions: { "29.7.0": "30 days", "30.0.0": "10 days" },
    });

    expect(levelOf(await rowOf("jest", "30.0.0"))).toEqual([
      "low",
      ["dev_only"],
    ]);
  });

  it("rates a prod minor jump review", async () => {
    await projectDeclaring("api", ["express@4.18.0"]);
    await seed.store();
    await packages.publish({
      name: "express",
      versions: { "4.18.0": "30 days", "4.19.0": "10 days" },
    });

    expect(levelOf(await rowOf("express", "4.19.0"))).toEqual([
      "review",
      ["minor_jump"],
    ]);
  });

  it("rates a prod major jump high", async () => {
    await projectDeclaring("api", ["express@4.18.0"]);
    await seed.store();
    await packages.publish({
      name: "express",
      versions: { "4.18.0": "30 days", "5.0.0": "10 days" },
    });

    expect(levelOf(await rowOf("express", "5.0.0"))).toEqual([
      "high",
      ["major_jump"],
    ]);
  });

  it("rates new direct dependencies review and lists them by name", async () => {
    await projectDeclaring("api", ["axios@1.6.0"]);
    await seed.store();
    await packages.publish({
      name: "axios",
      versions: {
        "1.6.0": { age: "30 days", dependencies: { "follow-redirects": "^1" } },
        "1.6.8": {
          age: "10 days",
          dependencies: {
            "follow-redirects": "^1",
            "proxy-from-env": "^1",
            "form-data": "^4",
          },
        },
      },
    });

    const row = await rowOf("axios", "1.6.8");

    expect(levelOf(row)).toEqual([
      "review",
      ["new_dependencies", "patch_jump"],
    ]);
    expect(row.members[0]!.new_dependencies).toEqual([
      "form-data",
      "proxy-from-env",
    ]);
  });

  it("leaves out composer platform requirements from new dependencies", async () => {
    const projectId = await seed.project("shop");
    await seed.analysis({
      projectId,
      sbomPlugin: "php-sbom",
      workspaces: {
        ".": { findings: [], topLevel: ["monolog/monolog@2.9.1"] },
      },
    });
    await seed.store();
    await packages.publish({
      name: "monolog/monolog",
      ecosystem: "packagist",
      versions: {
        "2.9.1": { age: "30 days", dependencies: { php: ">=7.2" } },
        "2.9.3": {
          age: "10 days",
          dependencies: { php: ">=8.1", "ext-json": "*", "psr/log": "^2" },
        },
      },
    });

    const row = await rowOf("monolog/monolog", "2.9.3");

    expect(levelOf(row)).toEqual([
      "review",
      ["new_dependencies", "patch_jump"],
    ]);
    expect(row.members[0]!.new_dependencies).toEqual(["psr/log"]);
  });

  it("rates a licence change between the resolved and target versions high", async () => {
    await projectDeclaring("api", ["redis-client@1.2.0", "stable@1.0.0"]);
    await seed.store();
    await packages.publish({
      name: "redis-client",
      license: "MIT",
      versions: {
        "1.2.0": {
          age: "30 days",
          extra: { license_expression: "BSD-3-Clause" },
        },
        "1.2.1": { age: "10 days", extra: { license_expression: "SSPL-1.0" } },
      },
    });
    // Neither version names its own licence: both fall back to the package's.
    await packages.publish({
      name: "stable",
      license: "MIT",
      versions: { "1.0.0": "30 days", "1.0.1": "10 days" },
    });

    expect(levelOf(await rowOf("redis-client", "1.2.1"))).toEqual([
      "high",
      ["license_change", "patch_jump"],
    ]);
    expect(levelOf(await rowOf("stable", "1.0.1"))).toEqual([
      "low",
      ["patch_jump"],
    ]);
  });

  it("rates a target inside a known vulnerable range high", async () => {
    await projectDeclaring("api", ["minimist@1.2.0"]);
    await seed.store();
    await packages.publish({
      name: "minimist",
      versions: { "1.2.0": "60 days", "1.2.3": "20 days", "1.2.6": "10 days" },
    });
    // 1.2.3 is affected; 1.2.6 is fixed. Retired records do not count.
    await advisory("GHSA-aaaa-bbbb-cccc", "minimist", "npm", "1.2.6");
    await advisory("GHSA-dddd-eeee-ffff", "minimist", "npm", "9.9.9", {
      retired: true,
    });

    expect(
      (await rows()).map((r) => [r.members[0]!.target_version, ...levelOf(r)]),
    ).toEqual([["1.2.6", "low", ["patch_jump"]]]);

    // With 1.2.6 too new, the target is the affected 1.2.3.
    await testHelper
      .getDataSource()
      .query(
        `UPDATE organization SET minimum_release_age_days = 15 WHERE id = $1`,
        [user.organization.id],
      );
    expect(levelOf(await rowOf("minimist", "1.2.3"))).toEqual([
      "high",
      ["vulnerable_target", "patch_jump"],
    ]);
  });

  it("takes the highest level across the row's projects, listing every reason from high to low", async () => {
    await projectDeclaring("api", ["express@4.17.0"]);
    await projectDeclaring("docs", [], ["express@4.17.0"]);
    await projectDeclaring("web", ["express@4.18.2"]);
    await seed.store();
    await packages.publish({
      name: "express",
      versions: {
        "4.17.0": "60 days",
        "4.18.2": "30 days",
        "4.18.3": "10 days",
      },
    });

    // api jumps a minor, web a patch, docs is dev only: review wins.
    expect(levelOf(await rowOf("express", "4.18.3"))).toEqual([
      "review",
      ["minor_jump", "patch_jump", "dev_only"],
    ]);
  });

  it("counts the vulnerabilities a direct upgrade at or below the target resolves, linking the worst", async () => {
    const projectId = await seed.project("api");
    await seed.analysis({
      projectId,
      workspaces: {
        ".": {
          topLevel: ["lodash@4.17.15"],
          findings: [
            finding("CVE-2099-0001", "lodash", "4.17.15", "4.17.19", 7.5),
            finding("CVE-2099-0002", "lodash", "4.17.15", "4.17.19", 9.8),
          ],
        },
      },
    });
    const other = await seed.project("web");
    await seed.analysis({
      projectId: other,
      workspaces: {
        ".": {
          topLevel: ["lodash@4.17.15"],
          findings: [
            finding("CVE-2099-0002", "lodash", "4.17.15", "4.17.19", 9.8),
            // Its fix is beyond the same-major target.
            finding("CVE-2099-0003", "lodash", "4.17.15", "5.0.0", 5.0),
          ],
        },
      },
    });
    await seed.store();
    await packages.publish({
      name: "lodash",
      versions: {
        "4.17.15": "60 days",
        "4.17.21": "20 days",
        "5.0.0": "10 days",
      },
    });

    const sameMajor = await rowOf("lodash", "4.17.21");
    const latest = await rowOf("lodash", "5.0.0");

    // web's plan upgrades to 5.0.0 for both its findings, so only api counts.
    expect([
      sameMajor.resolved_vulnerability_count,
      sameMajor.resolved_vulnerability_id,
    ]).toEqual([2, "CVE-2099-0002"]);
    expect([
      latest.resolved_vulnerability_count,
      latest.resolved_vulnerability_id,
    ]).toEqual([3, "CVE-2099-0002"]);
  });

  it("counts no vulnerabilities for an update that resolves none", async () => {
    await projectDeclaring("api", ["chalk@5.0.0"]);
    await seed.store();
    await packages.publish({
      name: "chalk",
      versions: { "5.0.0": "60 days", "5.3.0": "10 days" },
    });

    const row = await rowOf("chalk", "5.3.0");

    expect([
      row.resolved_vulnerability_count,
      row.resolved_vulnerability_id,
    ]).toEqual([0, null]);
  });

  it("links the changelog on GitHub or GitLab, else the homepage", async () => {
    await projectDeclaring("api", [
      "on-github@1.0.0",
      "on-gitlab@1.0.0",
      "homepage-only@1.0.0",
      "nothing@1.0.0",
    ]);
    await seed.store();
    const versions = { "1.0.0": "30 days", "1.0.1": "10 days" };
    await packages.publish({
      name: "on-github",
      versions,
      source: "git+https://github.com/acme/on-github.git",
      homepage: "https://on-github.dev",
    });
    await packages.publish({
      name: "on-gitlab",
      versions,
      source: "https://gitlab.com/acme/on-gitlab",
    });
    await packages.publish({
      name: "homepage-only",
      versions,
      source: "https://example.org/acme/homepage-only.git",
      homepage: "https://homepage-only.dev",
    });
    await packages.publish({ name: "nothing", versions });

    const changelog = Object.fromEntries(
      (await rows()).map((r) => [
        r.members[0]!.package,
        r.members[0]!.changelog_url,
      ]),
    );

    expect(changelog).toEqual({
      "on-github": "https://github.com/acme/on-github/releases",
      "on-gitlab": "https://gitlab.com/acme/on-gitlab/-/releases",
      "homepage-only": "https://homepage-only.dev",
      nothing: null,
    });
  });
});
