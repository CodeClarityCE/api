import { DataSource } from "typeorm";

import { MemberRole } from "../../src/base_modules/organizations/memberships/orgMembership.types";
import { testHelper, type TestUser } from "../utils/integration-test-helper";
import {
  KnowledgePackageFixtures,
  type VersionFixture,
} from "../utils/knowledge-package-fixtures";
import {
  createRunDatabase,
  dropRunDatabase,
  runDatabaseName,
} from "../utils/run-database";
import { VulnerabilityInstanceFixtures } from "../utils/vulnerability-instance-fixtures";

interface ImpactRow {
  members: { package: string; target_version: string }[];
  impact: string;
  impact_reasons: string[];
}

// A version published `age` ago; `scripts` is what the npm importer recorded, undefined when it recorded nothing.
const version = (age: string, scripts?: boolean): VersionFixture => ({
  age,
  extra: scripts === undefined ? {} : { has_install_script: scripts },
});

describe("Available updates install scripts (e2e)", () => {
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
      email: "admin@updates-install-scripts.com",
      role: MemberRole.ADMIN,
    });
    seed = new VulnerabilityInstanceFixtures(user);
  });

  // The impact of the only row, for a dev dependency so the jump adds no high reason.
  const impactOfDevUpdate = async (
    resolved: VersionFixture,
    target: VersionFixture,
  ): Promise<[string, string[]]> => {
    const projectId = await seed.project("api");
    await seed.analysis({
      projectId,
      workspaces: {
        ".": { findings: [], topLevel: [], devTopLevel: ["esbuild@0.20.0"] },
      },
    });
    await seed.store();
    await packages.publish({
      name: "esbuild",
      versions: { "0.20.0": resolved, "0.20.1": target },
    });
    const response = await testHelper.makeAuthenticatedRequest(
      "GET",
      `/org/${user.organization.id}/updates`,
      user.accessToken,
    );
    expect(response.statusCode).toBe(200);
    const [row] = (response.json() as { data: { rows: ImpactRow[] } }).data
      .rows;
    expect(row?.members[0]?.target_version).toBe("0.20.1");
    return [row!.impact, row!.impact_reasons];
  };

  it("rates a target that adds install scripts high, still showing it is dev only", async () => {
    expect(
      await impactOfDevUpdate(
        version("30 days", false),
        version("10 days", true),
      ),
    ).toEqual(["high", ["install_scripts", "dev_only"]]);
  });

  it("gives no reason when the resolved version already had install scripts", async () => {
    expect(
      await impactOfDevUpdate(
        version("30 days", true),
        version("10 days", true),
      ),
    ).toEqual(["low", ["dev_only"]]);
  });

  it("gives no reason for versions the importer recorded nothing for", async () => {
    expect(
      await impactOfDevUpdate(version("30 days"), version("10 days")),
    ).toEqual(["low", ["dev_only"]]);
  });

  it("gives no reason when only the target has a recorded value", async () => {
    expect(
      await impactOfDevUpdate(version("30 days"), version("10 days", true)),
    ).toEqual(["low", ["dev_only"]]);
  });
});
