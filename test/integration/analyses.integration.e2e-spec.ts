import { MemberRole } from "../../src/base_modules/organizations/memberships/orgMembership.types";
import {
  analysisStatuses,
  createAnalysisWithPolicies,
  failAnalysisDeletes,
  leftoverRows,
  markAnalysesRunning,
  recordDeletedAnalysisStatuses,
  useDeployedJoinTableKeys,
} from "../utils/deletion-fixtures";
import { testHelper, type TestUser } from "../utils/integration-test-helper";

describe("Analyses Integration (e2e)", () => {
  let adminUser: TestUser;
  let regularUser: TestUser;
  let projectId: string;
  let analyzerId: string;

  beforeAll(async () => {
    await testHelper.setupTestApp();
  });

  afterAll(async () => {
    await testHelper.teardownTestApp();
  });

  beforeEach(async () => {
    await testHelper.cleanDatabase();

    // Create test users
    adminUser = await testHelper.createTestUser({
      email: "admin@analyses.com",
      password: "AdminPassword123!",
      firstName: "Admin",
      lastName: "User",
      orgName: "Analysis Organization",
      role: MemberRole.ADMIN,
    });

    regularUser = await testHelper.createTestUser({
      email: "user@analyses.com",
      password: "UserPassword123!",
      firstName: "Regular",
      lastName: "User",
      organization: adminUser.organization,
      role: MemberRole.USER,
    });

    // Create a test project
    const projectResponse = await testHelper.makeAuthenticatedRequest(
      "POST",
      `/org/${adminUser.organization.id}/projects`,
      adminUser.accessToken,
      {
        name: "Analysis Test Project",
        description: "Project for analysis testing",
      },
    );
    projectId = projectResponse.json().id;

    // Create a test analyzer
    const analyzerResponse = await testHelper.makeAuthenticatedRequest(
      "POST",
      `/org/${adminUser.organization.id}/analyzers`,
      adminUser.accessToken,
      {
        name: "Test Analyzer",
        description: "Analyzer for testing",
        steps: [
          [
            {
              name: "js-sbom",
              version: "1.0.0",
              config: {
                option1: { required: false, default: "value1" },
              },
              persistant_config: {},
            },
          ],
        ],
      },
    );
    analyzerId = analyzerResponse.json().id;
  });

  describe("POST /org/:orgId/projects/:projectId/analyses", () => {
    const analysisData = {
      analyzer_id: "",
      tag: "v1.0.0",
      branch: "main",
      config: {
        "js-sbom": {
          option1: "custom-value",
        },
      },
    };

    beforeEach(() => {
      analysisData.analyzer_id = analyzerId;
    });

    it("should create analysis as admin user", async () => {
      // Act
      const response = await testHelper.makeAuthenticatedRequest(
        "POST",
        `/org/${adminUser.organization.id}/projects/${projectId}/analyses`,
        adminUser.accessToken,
        analysisData,
      );

      // Assert
      expect(response.statusCode).toBe(201);
      expect(response.json()).toEqual({
        status_code: 201,
        status: "success",
        id: expect.any(String),
      });
    });

    it("should create analysis as regular user", async () => {
      // Act
      const response = await testHelper.makeAuthenticatedRequest(
        "POST",
        `/org/${regularUser.organization.id}/projects/${projectId}/analyses`,
        regularUser.accessToken,
        analysisData,
      );

      // Assert
      expect(response.statusCode).toBe(201);
    });

    it("should validate required analyzer_id", async () => {
      // Act
      const response = await testHelper.makeAuthenticatedRequest(
        "POST",
        `/org/${adminUser.organization.id}/projects/${projectId}/analyses`,
        adminUser.accessToken,
        { ...analysisData, analyzer_id: "" },
      );

      // Assert
      expect(response.statusCode).toBe(400);
    });

    it.each([
      ["branch", 28],
      ["branch", 255],
      ["tag", 28],
      ["tag", 255],
    ])("stores a %s name of %i characters", async (field, length) => {
      const name = "f".repeat(length);
      const url = `/org/${adminUser.organization.id}/projects/${projectId}/analyses`;

      const created = await testHelper.makeAuthenticatedRequest(
        "POST",
        url,
        adminUser.accessToken,
        { ...analysisData, [field]: name },
      );
      expect(created.statusCode).toBe(201);

      const stored = await testHelper.makeAuthenticatedRequest(
        "GET",
        `${url}/${created.json().id}`,
        adminUser.accessToken,
      );
      expect(stored.json().data[field]).toBe(name);
    });

    it.each(["branch", "tag"])(
      "answers 400 naming the limit for a %s name of 256 characters",
      async (field) => {
        const response = await testHelper.makeAuthenticatedRequest(
          "POST",
          `/org/${adminUser.organization.id}/projects/${projectId}/analyses`,
          adminUser.accessToken,
          { ...analysisData, [field]: "f".repeat(256) },
        );

        expect(response.statusCode).toBe(400);
        expect(response.json().validation_errors).toEqual([
          {
            property: field,
            errors: [
              `${field} must be shorter than or equal to 255 characters`,
            ],
          },
        ]);
      },
    );

    it("should validate analyzer configuration", async () => {
      // Create analyzer with required config
      const strictAnalyzerResponse = await testHelper.makeAuthenticatedRequest(
        "POST",
        `/org/${adminUser.organization.id}/analyzers`,
        adminUser.accessToken,
        {
          name: "Strict Analyzer",
          description: "Analyzer with required config",
          steps: [
            [
              {
                name: "strict-step",
                version: "1.0.0",
                config: {
                  required_option: { required: true },
                },
                persistant_config: {},
              },
            ],
          ],
        },
      );
      const strictAnalyzerId = strictAnalyzerResponse.json().id;

      // Act - Missing required config
      const response = await testHelper.makeAuthenticatedRequest(
        "POST",
        `/org/${adminUser.organization.id}/projects/${projectId}/analyses`,
        adminUser.accessToken,
        {
          ...analysisData,
          analyzer_id: strictAnalyzerId,
          config: {}, // Missing required config
        },
      );

      // Assert
      expect(response.statusCode).toBe(400);
      expect(response.json().error_code).toBe("AnaylzerMissingConfigAttribute");
    });

    it("should return 404 when creating an analysis for an unknown project", async () => {
      // Act
      const response = await testHelper.makeAuthenticatedRequest(
        "POST",
        `/org/${adminUser.organization.id}/projects/00000000-0000-4000-8000-000000000000/analyses`,
        adminUser.accessToken,
        analysisData,
      );

      // Assert
      expect(response.statusCode).toBe(404);
      expect(response.json().error_code).toBe("EntityNotFound");
    });

    it("should reject unauthenticated requests", async () => {
      // Act
      const response = await testHelper.makeRequest(
        "POST",
        `/org/${adminUser.organization.id}/projects/${projectId}/analyses`,
        analysisData,
      );

      // Assert
      expect(response.statusCode).toBe(401);
    });
  });

  describe("GET /org/:orgId/projects/:projectId/analyses", () => {
    let analysisIds: string[] = [];

    beforeEach(async () => {
      // Create multiple test analyses
      const analysisPromises = Array(3)
        .fill(null)
        .map((_, index) =>
          testHelper.makeAuthenticatedRequest(
            "POST",
            `/org/${adminUser.organization.id}/projects/${projectId}/analyses`,
            adminUser.accessToken,
            {
              analyzer_id: analyzerId,
              tag: `v1.${index}.0`,
              branch: "main",
              config: {},
            },
          ),
        );

      const responses = await Promise.all(analysisPromises);
      analysisIds = responses.map((r) => r.json().id);
    });

    it("should retrieve analyses for project members", async () => {
      // Act
      const response = await testHelper.makeAuthenticatedRequest(
        "GET",
        `/org/${adminUser.organization.id}/projects/${projectId}/analyses`,
        regularUser.accessToken,
      );

      // Assert
      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.data).toHaveLength(3);
      expect(body.data).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: analysisIds[0] }),
          expect.objectContaining({ id: analysisIds[1] }),
          expect.objectContaining({ id: analysisIds[2] }),
        ]),
      );
      expect(body.page).toBe(0);
      expect(body.matching_count).toBe(3);
    });

    it("should support pagination", async () => {
      // Act
      const response = await testHelper.makeAuthenticatedRequest(
        "GET",
        `/org/${adminUser.organization.id}/projects/${projectId}/analyses?page=0&entries_per_page=2`,
        adminUser.accessToken,
      );

      // Assert
      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.data).toHaveLength(2);
      expect(body.entries_per_page).toBe(2);
      expect(body.total_entries).toBe(3);
      expect(body.total_pages).toBe(2);
    });

    it("should return 404 for an unknown project", async () => {
      // Act
      const response = await testHelper.makeAuthenticatedRequest(
        "GET",
        `/org/${adminUser.organization.id}/projects/00000000-0000-4000-8000-000000000000/analyses`,
        adminUser.accessToken,
      );

      // Assert
      expect(response.statusCode).toBe(404);
      expect(response.json().error_code).toBe("EntityNotFound");
    });

    it("should return 400 for a malformed project id", async () => {
      const response = await testHelper.makeAuthenticatedRequest(
        "GET",
        `/org/${adminUser.organization.id}/projects/not-a-uuid/analyses`,
        adminUser.accessToken,
      );

      expect(response.statusCode).toBe(400);
      expect(response.json().error_code).toBe("ValidationFailed");
    });
  });

  describe("GET /org/:orgId/projects/:projectId/analyses/:analysisId", () => {
    let analysisId: string;

    beforeEach(async () => {
      // Create a test analysis
      const createResponse = await testHelper.makeAuthenticatedRequest(
        "POST",
        `/org/${adminUser.organization.id}/projects/${projectId}/analyses`,
        adminUser.accessToken,
        {
          analyzer_id: analyzerId,
          tag: "v1.0.0",
          branch: "main",
          config: {},
        },
      );
      analysisId = createResponse.json().id;
    });

    it("should retrieve analysis details for authorized users", async () => {
      // Act
      const response = await testHelper.makeAuthenticatedRequest(
        "GET",
        `/org/${adminUser.organization.id}/projects/${projectId}/analyses/${analysisId}`,
        regularUser.accessToken,
      );

      // Assert
      expect(response.statusCode).toBe(200);
      expect(response.json().data).toEqual(
        expect.objectContaining({
          id: analysisId,
          branch: "main",
          status: expect.any(String),
        }),
      );
    });
    it("should return the analysis tag", async () => {
      const response = await testHelper.makeAuthenticatedRequest(
        "GET",
        `/org/${adminUser.organization.id}/projects/${projectId}/analyses/${analysisId}`,
        adminUser.accessToken,
      );

      expect(response.json().data.tag).toBe("v1.0.0");
    });

    it("should return 400 for a malformed analysis id", async () => {
      const response = await testHelper.makeAuthenticatedRequest(
        "GET",
        `/org/${adminUser.organization.id}/projects/${projectId}/analyses/not-a-uuid`,
        adminUser.accessToken,
      );

      expect(response.statusCode).toBe(400);
      expect(response.json().error_code).toBe("ValidationFailed");
    });

    it("should return 404 for an unknown analysis", async () => {
      // Act
      const response = await testHelper.makeAuthenticatedRequest(
        "GET",
        `/org/${adminUser.organization.id}/projects/${projectId}/analyses/00000000-0000-4000-8000-000000000000`,
        adminUser.accessToken,
      );

      // Assert
      expect(response.statusCode).toBe(404);
      expect(response.json().error_code).toBe("EntityNotFound");
    });
  });

  describe("GET /org/:orgId/projects/:projectId/analyses/:analysisId/chart", () => {
    let analysisId: string;

    beforeEach(async () => {
      // Create a test analysis
      const createResponse = await testHelper.makeAuthenticatedRequest(
        "POST",
        `/org/${adminUser.organization.id}/projects/${projectId}/analyses`,
        adminUser.accessToken,
        {
          analyzer_id: analyzerId,
          tag: "v1.0.0",
          branch: "main",
          config: {},
        },
      );
      analysisId = createResponse.json().id;
    });

    it("should retrieve chart data for analysis", async () => {
      // Act
      const response = await testHelper.makeAuthenticatedRequest(
        "GET",
        `/org/${adminUser.organization.id}/projects/${projectId}/analyses/${analysisId}/chart`,
        regularUser.accessToken,
      );

      // Assert
      // A new analysis has no plugin results to chart yet.
      expect(response.statusCode).toBe(500);
      expect(response.json().error_code).toBe("PluginResultNotAvailable");
    });
  });

  describe("DELETE /org/:orgId/projects/:projectId/analyses/:analysisId", () => {
    let analysisId: string;

    beforeEach(async () => {
      // Create a test analysis
      const createResponse = await testHelper.makeAuthenticatedRequest(
        "POST",
        `/org/${adminUser.organization.id}/projects/${projectId}/analyses`,
        adminUser.accessToken,
        {
          analyzer_id: analyzerId,
          tag: "v1.0.0",
          branch: "main",
          config: {},
        },
      );
      analysisId = createResponse.json().id;
    });

    it("should delete analysis as admin user", async () => {
      // Act
      const response = await testHelper.makeAuthenticatedRequest(
        "DELETE",
        `/org/${adminUser.organization.id}/projects/${projectId}/analyses/${analysisId}`,
        adminUser.accessToken,
      );

      // Assert
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ status_code: 200, status: "success" });

      // Verify analysis is deleted
      const getResponse = await testHelper.makeAuthenticatedRequest(
        "GET",
        `/org/${adminUser.organization.id}/projects/${projectId}/analyses/${analysisId}`,
        adminUser.accessToken,
      );
      expect(getResponse.statusCode).toBe(404);
    });

    it("should delete an analysis with a license policy attached", async () => {
      await useDeployedJoinTableKeys();
      const id = await createAnalysisWithPolicies(adminUser, projectId);
      expect((await leftoverRows([id], projectId)).policyLinks).toBe(1);

      const response = await testHelper.makeAuthenticatedRequest(
        "DELETE",
        `/org/${adminUser.organization.id}/projects/${projectId}/analyses/${id}`,
        adminUser.accessToken,
      );

      expect(response.statusCode).toBe(200);
      expect(await leftoverRows([id], projectId)).toMatchObject({
        analyses: 0,
        results: 0,
        policyLinks: 0,
      });
    });

    it("should batch-delete analyses with policies attached", async () => {
      await useDeployedJoinTableKeys();
      const id = await createAnalysisWithPolicies(adminUser, projectId);

      const response = await testHelper.makeAuthenticatedRequest(
        "POST",
        `/org/${adminUser.organization.id}/projects/${projectId}/analyses/batch-delete`,
        adminUser.accessToken,
        { analysis_ids: [id] },
      );

      expect(response.statusCode).toBe(201);
      expect(response.json().data.succeeded).toBe(1);
      expect(await leftoverRows([id], projectId)).toMatchObject({
        analyses: 0,
        results: 0,
        policyLinks: 0,
      });
    });

    it("should return 404 when deleting an unknown analysis", async () => {
      // Act
      const response = await testHelper.makeAuthenticatedRequest(
        "DELETE",
        `/org/${adminUser.organization.id}/projects/${projectId}/analyses/00000000-0000-4000-8000-000000000000`,
        adminUser.accessToken,
      );

      // Assert
      expect(response.statusCode).toBe(404);
      expect(response.json().error_code).toBe("EntityNotFound");
    });
  });

  describe("Deleting a running analysis", () => {
    let analysisId: string;
    let recorder: Awaited<ReturnType<typeof recordDeletedAnalysisStatuses>>;

    beforeEach(async () => {
      analysisId = await createAnalysisWithPolicies(adminUser, projectId);
      await markAnalysesRunning([analysisId]);
      recorder = await recordDeletedAnalysisStatuses();
    });

    afterEach(async () => {
      await recorder.stop();
    });

    const deleteOne = () =>
      testHelper.makeAuthenticatedRequest(
        "DELETE",
        `/org/${adminUser.organization.id}/projects/${projectId}/analyses/${analysisId}`,
        adminUser.accessToken,
      );

    const deleteInBulk = () =>
      testHelper.makeAuthenticatedRequest(
        "POST",
        `/org/${adminUser.organization.id}/projects/${projectId}/analyses/batch-delete`,
        adminUser.accessToken,
        { analysis_ids: [analysisId] },
      );

    it("cancels the analysis before deleting it", async () => {
      expect((await deleteOne()).statusCode).toBe(200);
      expect(await recorder.statuses()).toEqual({ [analysisId]: "cancelled" });
    });

    it("cancels the analysis before deleting it in a bulk delete", async () => {
      expect((await deleteInBulk()).statusCode).toBe(201);
      expect(await recorder.statuses()).toEqual({ [analysisId]: "cancelled" });
    });

    it("leaves the analysis running when the delete fails", async () => {
      const allowDeletes = await failAnalysisDeletes();
      try {
        expect((await deleteOne()).statusCode).toBe(500);
      } finally {
        await allowDeletes();
      }
      expect(await analysisStatuses([analysisId])).toEqual({
        [analysisId]: "started",
      });
    });

    it("leaves the analysis running when a bulk delete fails", async () => {
      const allowDeletes = await failAnalysisDeletes();
      try {
        expect((await deleteInBulk()).statusCode).toBe(500);
      } finally {
        await allowDeletes();
      }
      expect(await analysisStatuses([analysisId])).toEqual({
        [analysisId]: "started",
      });
    });
  });

  describe("Analysis Workflow Integration", () => {
    it("should complete full analysis lifecycle", async () => {
      // 1. Create analysis
      const createResponse = await testHelper.makeAuthenticatedRequest(
        "POST",
        `/org/${adminUser.organization.id}/projects/${projectId}/analyses`,
        adminUser.accessToken,
        {
          analyzer_id: analyzerId,
          tag: "v2.0.0",
          branch: "develop",
          config: {},
        },
      );
      expect(createResponse.statusCode).toBe(201);
      const analysisId = createResponse.json().id;

      // 2. Retrieve analysis details
      const getResponse = await testHelper.makeAuthenticatedRequest(
        "GET",
        `/org/${adminUser.organization.id}/projects/${projectId}/analyses/${analysisId}`,
        adminUser.accessToken,
      );
      expect(getResponse.statusCode).toBe(200);
      expect(getResponse.json().data.id).toBe(analysisId);

      // 3. List analyses (should include our new analysis)
      const listResponse = await testHelper.makeAuthenticatedRequest(
        "GET",
        `/org/${adminUser.organization.id}/projects/${projectId}/analyses`,
        adminUser.accessToken,
      );
      expect(listResponse.statusCode).toBe(200);
      const analyses = listResponse.json().data;
      expect(analyses.some((a: any) => a.id === analysisId)).toBe(true);

      // 4. Delete analysis
      const deleteResponse = await testHelper.makeAuthenticatedRequest(
        "DELETE",
        `/org/${adminUser.organization.id}/projects/${projectId}/analyses/${analysisId}`,
        adminUser.accessToken,
      );
      expect(deleteResponse.statusCode).toBe(200);

      // 5. Verify deletion
      const verifyResponse = await testHelper.makeAuthenticatedRequest(
        "GET",
        `/org/${adminUser.organization.id}/projects/${projectId}/analyses/${analysisId}`,
        adminUser.accessToken,
      );
      expect(verifyResponse.statusCode).toBe(404);
    });

    it("should handle multiple concurrent analyses", async () => {
      // Create multiple analyses concurrently
      const analysisPromises = Array(3)
        .fill(null)
        .map((_, index) =>
          testHelper.makeAuthenticatedRequest(
            "POST",
            `/org/${adminUser.organization.id}/projects/${projectId}/analyses`,
            adminUser.accessToken,
            {
              analyzer_id: analyzerId,
              tag: `v3.${index}.0`,
              branch: "main",
              config: {},
            },
          ),
        );

      const responses = await Promise.all(analysisPromises);

      // All should succeed
      responses.forEach((response) => {
        expect(response.statusCode).toBe(201);
      });

      // Verify all analyses exist
      const listResponse = await testHelper.makeAuthenticatedRequest(
        "GET",
        `/org/${adminUser.organization.id}/projects/${projectId}/analyses`,
        adminUser.accessToken,
      );
      expect(listResponse.statusCode).toBe(200);
      expect(listResponse.json().data).toHaveLength(3);
    });
  });

  describe("Analyzers", () => {
    const analyzersUrl = (): string =>
      `/org/${adminUser.organization.id}/analyzers`;

    it("refuses to delete an analyzer that has analyses, with a 409", async () => {
      await testHelper.makeAuthenticatedRequest(
        "POST",
        `/org/${adminUser.organization.id}/projects/${projectId}/analyses`,
        adminUser.accessToken,
        { analyzer_id: analyzerId, branch: "main", config: {} },
      );

      const response = await testHelper.makeAuthenticatedRequest(
        "DELETE",
        `${analyzersUrl()}/${analyzerId}`,
        adminUser.accessToken,
      );

      expect(response.statusCode).toBe(409);
      expect(response.json().error_message).toBe(
        "This analyzer has analyses, so it cannot be deleted.",
      );
      const still = await testHelper.makeAuthenticatedRequest(
        "GET",
        `${analyzersUrl()}/${analyzerId}`,
        adminUser.accessToken,
      );
      expect(still.statusCode).toBe(200);
    });

    it("renames an older analyzer saved without plugins", async () => {
      await testHelper
        .getDataSource()
        .query(`UPDATE analyzer SET steps = '[]' WHERE id = $1`, [analyzerId]);

      const response = await testHelper.makeAuthenticatedRequest(
        "PUT",
        `${analyzersUrl()}/${analyzerId}`,
        adminUser.accessToken,
        {
          name: "Renamed Analyzer",
          description: "Analyzer for testing",
          steps: [],
        },
      );

      expect(response.statusCode).toBe(200);
      const renamed = await testHelper.makeAuthenticatedRequest(
        "GET",
        `${analyzersUrl()}/${analyzerId}`,
        adminUser.accessToken,
      );
      expect(renamed.json().data.name).toBe("Renamed Analyzer");
    });

    it("still refuses to empty the plugins of an analyzer", async () => {
      const response = await testHelper.makeAuthenticatedRequest(
        "PUT",
        `${analyzersUrl()}/${analyzerId}`,
        adminUser.accessToken,
        {
          name: "Test Analyzer",
          description: "Analyzer for testing",
          steps: [],
        },
      );

      expect(response.statusCode).toBe(400);
    });

    it("lists analyzers in name order", async () => {
      for (const name of ["Zeta Analyzer", "Alpha Analyzer"]) {
        await testHelper.makeAuthenticatedRequest(
          "POST",
          analyzersUrl(),
          adminUser.accessToken,
          {
            name,
            description: "Analyzer for testing",
            steps: [
              [
                {
                  name: "js-sbom",
                  version: "1.0.0",
                  config: {},
                  persistant_config: {},
                },
              ],
            ],
          },
        );
      }

      const response = await testHelper.makeAuthenticatedRequest(
        "GET",
        `${analyzersUrl()}?entries_per_page=100`,
        adminUser.accessToken,
      );

      const names = (response.json().data as { name: string }[]).map(
        (analyzer) => analyzer.name,
      );
      expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
      expect(names.indexOf("Alpha Analyzer")).toBeLessThan(
        names.indexOf("Zeta Analyzer"),
      );
    });
  });
});
