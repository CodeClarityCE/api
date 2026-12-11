import { randomUUID } from "crypto";

import { Analysis } from "../../src/base_modules/analyses/analysis.entity";
import { Analyzer } from "../../src/base_modules/analyzers/analyzer.entity";
import { MemberRole } from "../../src/base_modules/organizations/memberships/orgMembership.types";
import type { Organization } from "../../src/base_modules/organizations/organization.entity";
import { auditEntries } from "../utils/audit-log";
import { createProject } from "../utils/deletion-fixtures";
import { testHelper, type TestUser } from "../utils/integration-test-helper";

const DAY = 86_400_000;

// Two organizations: each can change only its own analyzers, and run only
// its own or global ones.
describe("Analyzers across organizations (e2e)", () => {
  let acme: TestUser;
  let other: TestUser;
  let ownId: string;
  let foreignId: string;
  let globalId: string;

  beforeAll(async () => {
    await testHelper.setupTestApp();
  });

  afterAll(async () => {
    await testHelper.teardownTestApp();
  });

  beforeEach(async () => {
    await testHelper.cleanDatabase();
    acme = await testHelper.createTestUser({
      email: "acme-admin@example.com",
      orgName: "Acme",
    });
    other = await testHelper.createTestUser({
      email: "other-admin@example.com",
      orgName: "Other",
    });
    ownId = await saveAnalyzer({ organization: acme.organization });
    foreignId = await saveAnalyzer({ organization: other.organization });
    globalId = await saveAnalyzer({ global: true });
  });

  async function saveAnalyzer(values: {
    global?: boolean;
    organization?: Organization;
  }): Promise<string> {
    const saved = await testHelper
      .getDataSource()
      .getRepository(Analyzer)
      .save({
        name: "Original",
        global: false,
        description: "As first saved",
        created_on: new Date(),
        steps: [[{ name: "js-sbom", version: "1.0.0", config: {} }]],
        supported_languages: ["javascript"],
        logo: "js",
        ...values,
      } as unknown as Analyzer);
    return saved.id;
  }

  // The whole stored row, to compare before and after.
  async function storedAnalyzer(id: string): Promise<unknown> {
    const [row] = await testHelper
      .getDataSource()
      .query(`SELECT * FROM analyzer WHERE id = $1`, [id]);
    return row;
  }

  async function storedAnalyses(): Promise<Analysis[]> {
    return testHelper
      .getDataSource()
      .getRepository(Analysis)
      .find({ relations: { analyzer: true, organization: true } });
  }

  // Calls an analyzer route of Acme as its admin.
  function onAnalyzer(
    method: "GET" | "PUT" | "DELETE",
    id: string,
  ): Promise<any> {
    return testHelper.makeAuthenticatedRequest(
      method,
      `/org/${acme.organization.id}/analyzers/${id}`,
      acme.accessToken,
      method === "PUT"
        ? {
            name: "Renamed",
            description: "Changed by Acme",
            steps: [[{ name: "js-sbom", version: "9.9.9", config: {} }]],
          }
        : undefined,
    );
  }

  function expectNotAuthorized(response: any): void {
    expect(response.json()).toMatchObject({ error_code: "NotAuthorized" });
    expect(response.statusCode).toBe(403);
  }

  function expectDoesNotExist(response: any): void {
    expect(response.json()).toMatchObject({
      error_code: "AnalyzerDoesNotExist",
    });
    expect(response.statusCode).toBe(400);
  }

  describe("updating and deleting", () => {
    const targets: [string, () => Promise<string>][] = [
      ["another organization's", async () => foreignId],
      ["a global", async () => globalId],
      [
        "a global one linked to the organization, a global",
        () => saveAnalyzer({ global: true, organization: acme.organization }),
      ],
    ];

    it.each(targets)("refuses to update %s analyzer", async (_, target) => {
      const id = await target();
      const before = await storedAnalyzer(id);

      expectNotAuthorized(await onAnalyzer("PUT", id));

      expect(await storedAnalyzer(id)).toEqual(before);
      expect(await auditEntries(acme, "AnalyzerUpdate")).toEqual([]);
    });

    it.each(targets)("refuses to delete %s analyzer", async (_, target) => {
      const id = await target();
      const before = await storedAnalyzer(id);

      expectNotAuthorized(await onAnalyzer("DELETE", id));

      expect(before).toBeDefined();
      expect(await storedAnalyzer(id)).toEqual(before);
      expect(await auditEntries(acme, "AnalyzerDelete")).toEqual([]);
    });

    it("says an analyzer to update does not exist", async () => {
      expectDoesNotExist(await onAnalyzer("PUT", randomUUID()));
    });

    it("lets an admin update their own analyzer", async () => {
      expect((await onAnalyzer("PUT", ownId)).statusCode).toBe(200);

      expect(await storedAnalyzer(ownId)).toMatchObject({
        name: "Renamed",
        description: "Changed by Acme",
        organizationId: acme.organization.id,
      });
    });

    it("lets an admin delete their own analyzer", async () => {
      expect((await onAnalyzer("DELETE", ownId)).statusCode).toBe(200);

      expect(await storedAnalyzer(ownId)).toBeUndefined();
    });
  });

  it("reads a global analyzer, and says which analyzers are global", async () => {
    const read = await onAnalyzer("GET", globalId);
    expect(read.statusCode).toBe(200);
    expect(read.json().data).toMatchObject({ id: globalId, global: true });

    const list = await testHelper.makeAuthenticatedRequest(
      "GET",
      `/org/${acme.organization.id}/analyzers?entries_per_page=100`,
      acme.accessToken,
    );
    const globals = Object.fromEntries(
      list
        .json()
        .data.map((a: { id: string; global: boolean }) => [a.id, a.global]),
    );
    expect(globals).toEqual({ [ownId]: false, [globalId]: true });
  });

  describe("starting an analysis", () => {
    let projectId: string;

    beforeEach(async () => {
      projectId = await createProject(acme, "acme-app");
    });

    // The access token of a plain member of Acme.
    async function memberToken(): Promise<string> {
      const member = await testHelper.createTestUser({
        email: "acme-member@example.com",
        organization: acme.organization,
        role: MemberRole.USER,
      });
      return member.accessToken;
    }

    async function analyzeToken(): Promise<string> {
      const response = await testHelper.makeAuthenticatedRequest(
        "POST",
        `/org/${acme.organization.id}/tokens`,
        acme.accessToken,
        {
          name: "ci",
          scope: "analyze",
          expires_on: new Date(Date.now() + DAY).toISOString(),
        },
      );
      return response.json().data.secret;
    }

    function start(
      token: string,
      analyzerId: string,
      extra: Record<string, unknown> = {},
    ): Promise<any> {
      return testHelper.makeAuthenticatedRequest(
        "POST",
        `/org/${acme.organization.id}/projects/${projectId}/analyses`,
        token,
        { analyzer_id: analyzerId, branch: "main", config: {}, ...extra },
      );
    }

    const callers: [string, () => Promise<string>][] = [
      ["a member", memberToken],
      ["an ANALYZE token", analyzeToken],
    ];

    it.each(callers)(
      "refuses %s another organization's analyzer and stores nothing",
      async (_, issue) => {
        const token = await issue();

        expectNotAuthorized(await start(token, foreignId));
        expectNotAuthorized(
          await start(token, foreignId, {
            schedule_type: "daily",
            next_scheduled_run: new Date(Date.now() + DAY).toISOString(),
          }),
        );

        expect(await storedAnalyses()).toEqual([]);
      },
    );

    it.each(callers)(
      "tells %s that a missing analyzer does not exist",
      async (_, issue) => {
        expectDoesNotExist(await start(await issue(), randomUUID()));

        expect(await storedAnalyses()).toEqual([]);
      },
    );

    it.each(callers)(
      "lets %s use their own analyzer and a global one",
      async (_, issue) => {
        const token = await issue();

        for (const analyzerId of [ownId, globalId]) {
          expect((await start(token, analyzerId)).statusCode).toBe(201);
        }

        const stored = await storedAnalyses();
        expect(stored.map((a) => a.analyzer.id).sort()).toEqual(
          [ownId, globalId].sort(),
        );
        expect(stored.map((a) => a.organization.id)).toEqual([
          acme.organization.id,
          acme.organization.id,
        ]);
      },
    );

    it("schedules an analysis with a global analyzer", async () => {
      const response = await start(await memberToken(), globalId, {
        schedule_type: "daily",
        next_scheduled_run: new Date(Date.now() + DAY).toISOString(),
      });
      expect(response.statusCode).toBe(201);

      expect(await storedAnalyses()).toEqual([
        expect.objectContaining({
          schedule_type: "daily",
          analyzer: expect.objectContaining({ id: globalId }),
        }),
      ]);
    });

    it("analyses a project again with the same analyzer", async () => {
      const token = await memberToken();
      expect((await start(token, ownId)).statusCode).toBe(201);

      const again = await testHelper.makeAuthenticatedRequest(
        "POST",
        `/org/${acme.organization.id}/projects/${projectId}/analyses/reanalyse`,
        token,
      );
      expect(again.statusCode).toBe(201);

      const stored = await storedAnalyses();
      expect(stored.map((a) => a.analyzer.id)).toEqual([ownId, ownId]);
    });
  });
});
