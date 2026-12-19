import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";

import { MemberRole } from "../../src/base_modules/organizations/memberships/orgMembership.types";
import { testHelper, type TestUser } from "../utils/integration-test-helper";
import { VulnerabilityInstanceFixtures } from "../utils/vulnerability-instance-fixtures";

// What a pipeline reads to know that the results already leave out excepted vulnerabilities.
describe("exceptions_applied of a single analysis (e2e)", () => {
  let user: TestUser;
  let seed: VulnerabilityInstanceFixtures;
  let projectId: string;

  beforeAll(async () => {
    await testHelper.setupTestApp();
  });

  afterAll(async () => {
    await testHelper.teardownTestApp();
  });

  beforeEach(async () => {
    await testHelper.cleanDatabase();
    user = await testHelper.createTestUser({
      email: "admin@exceptions-applied.com",
      role: MemberRole.ADMIN,
    });
    seed = new VulnerabilityInstanceFixtures(user);
    projectId = await seed.project("api");
  });

  // TEST- ids are no CVEs, so no knowledge lookup runs.
  const analysis = (
    extra: { status?: string; vulnResults?: boolean } = {},
  ): Promise<string> =>
    seed.analysis({
      projectId,
      workspaces: {
        ".": { findings: [{ id: "TEST-0001", dependency: "lodash" }] },
      },
      ...extra,
    });

  async function exceptionsApplied(analysisId: string): Promise<unknown> {
    const response = await testHelper.makeAuthenticatedRequest(
      "GET",
      `/org/${user.organization.id}/projects/${projectId}/analyses/${analysisId}`,
      user.accessToken,
    );
    expect(response.statusCode).toBe(200);
    return response.json().data.exceptions_applied;
  }

  async function exceptedInstances(analysisId: string): Promise<unknown> {
    const response = await testHelper.makeAuthenticatedRequest(
      "GET",
      `/org/${user.organization.id}/projects/${projectId}/analysis/${analysisId}/vulnerabilities/stats?workspace=.`,
      user.accessToken,
    );
    expect(response.statusCode).toBe(200);
    return response.json().data.excepted_instance_count;
  }

  it("is false until the sweep stores the analysis, then true", async () => {
    const id = await analysis();
    expect(await exceptionsApplied(id)).toBe(false);

    await seed.store();

    expect(await exceptionsApplied(id)).toBe(true);
  });

  it("becomes true for an analysis without vulnerability results", async () => {
    const id = await analysis({ vulnResults: false });
    expect(await exceptionsApplied(id)).toBe(false);

    await seed.store();

    expect(await exceptionsApplied(id)).toBe(true);
  });

  it("becomes true for an experiment's analysis, without exceptions applying", async () => {
    const ordinary = await analysis();
    const id = await analysis();
    const data = testHelper.getDataSource();
    const [dataset] = await data.query(
      `INSERT INTO dataset (name, params, created_on, "organizationId") VALUES ('d', '{}', now(), $1) RETURNING id`,
      [user.organization.id],
    );
    const [entry] = await data.query(
      `INSERT INTO dataset_entry (rank, full_name, owner, repo, git_url, default_branch, stars, lockfiles, "datasetId")
       VALUES (1, 'acme/api', 'acme', 'api', 'https://github.com/acme/api', 'main', 1, '[]', $1) RETURNING id`,
      [dataset.id],
    );
    const [experiment] = await data.query(
      `INSERT INTO experiment (name, created_on, "organizationId", "datasetId") VALUES ('e', now(), $1, $2) RETURNING id`,
      [user.organization.id, dataset.id],
    );
    await data.query(
      `INSERT INTO experiment_run ("experimentId", "datasetEntryId", "analysisId") VALUES ($1, $2, $3)`,
      [experiment.id, entry.id, id],
    );

    await seed.store();
    await seed.exception(projectId, "TEST-0001");

    expect(await exceptionsApplied(id)).toBe(true);
    expect(await exceptedInstances(id)).toBe(0);
    expect(await exceptedInstances(ordinary)).toBe(1);
  });

  it.each(["failed", "failure", "cancelled"])(
    "stays false for an analysis that ended as %s",
    async (status) => {
      const id = await analysis({ status });

      await seed.store();

      expect(await exceptionsApplied(id)).toBe(false);
    },
  );

  it("is described in the API docs, with when to wait and the experiment gap", () => {
    const document = SwaggerModule.createDocument(
      testHelper.getApp(),
      new DocumentBuilder().build(),
    );

    expect(document.components?.schemas?.["Analysis"]).toMatchObject({
      properties: {
        exceptions_applied: {
          type: "boolean",
          description: expect.stringMatching(
            /only after a success.*experiment.*never apply/,
          ),
        },
      },
    });
  });
});
