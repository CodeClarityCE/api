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

interface ProjectRow {
  members: { package: string; target_version: string }[];
  impact: string;
  impact_reasons: string[];
  resolved_vulnerability_count: number;
  resolved_vulnerability_id: string | null;
  project_count: number;
  done_count: number;
  total_count: number;
  projects: { project_id: string }[];
}

describe("Available updates of one project (e2e)", () => {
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
      email: "admin@updates-project.com",
      role: MemberRole.ADMIN,
    });
    seed = new VulnerabilityInstanceFixtures(user);
  });

  const rows = async (
    query: string,
    token = user.accessToken,
    orgId = user.organization.id,
  ): Promise<ProjectRow[]> => {
    const response = await testHelper.makeAuthenticatedRequest(
      "GET",
      `/org/${orgId}/updates${query}`,
      token,
    );
    expect(response.statusCode).toBe(200);
    return (response.json() as { data: { rows: ProjectRow[] } }).data.rows;
  };

  // api declares express in prod with a vulnerability the update fixes; docs only in dev.
  const seedTwoProjects = async (): Promise<{ api: string; docs: string }> => {
    const api = await seed.project("api");
    await seed.analysis({
      projectId: api,
      workspaces: {
        ".": {
          topLevel: ["express@4.17.0"],
          findings: [
            {
              id: "CVE-2099-0101",
              dependency: "express",
              version: "4.17.0",
              score: 9.8,
              ranges: [{ source: "OSV", fixed: "4.18.0" }],
            },
          ],
        },
      },
    });
    const docs = await seed.project("docs");
    await seed.analysis({
      projectId: docs,
      workspaces: {
        ".": { findings: [], topLevel: [], devTopLevel: ["express@4.17.0"] },
      },
    });
    await seed.store();
    await packages.publish({
      name: "express",
      versions: { "4.17.0": "60 days", "4.18.3": "10 days" },
    });
    return { api, docs };
  };

  it("rates every row field on the chosen project alone", async () => {
    const { api, docs } = await seedTwoProjects();

    const [whole] = await rows("");
    const [docsOnly] = await rows(`?project_id=${docs}`);
    const [apiOnly] = await rows(`?project_id=${api}`);

    expect(whole).toMatchObject({
      impact: "review",
      resolved_vulnerability_count: 1,
      project_count: 2,
      total_count: 2,
    });
    expect(docsOnly).toMatchObject({
      impact: "low",
      impact_reasons: ["dev_only"],
      resolved_vulnerability_count: 0,
      resolved_vulnerability_id: null,
      project_count: 1,
      done_count: 0,
      total_count: 1,
      projects: [{ project_id: docs }],
    });
    expect(apiOnly).toMatchObject({
      impact: "review",
      impact_reasons: ["minor_jump"],
      resolved_vulnerability_count: 1,
      resolved_vulnerability_id: "CVE-2099-0101",
      project_count: 1,
      projects: [{ project_id: api }],
    });
  });

  it("lists nothing for a project of another organization", async () => {
    const { api } = await seedTwoProjects();
    const outsider = await testHelper.createTestUser({
      email: "outsider@updates-project.com",
      role: MemberRole.ADMIN,
    });

    expect(
      await rows(
        `?project_id=${api}`,
        outsider.accessToken,
        outsider.organization.id,
      ),
    ).toEqual([]);
  });
});
