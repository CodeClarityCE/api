import {
  Analysis,
  AnalysisStatus,
} from "../../src/base_modules/analyses/analysis.entity";
import { MemberRole } from "../../src/base_modules/organizations/memberships/orgMembership.types";
import { AiScan } from "../../src/codeclarity_modules/ai_scans/ai-scan.entity";
import { Result } from "../../src/codeclarity_modules/results/result.entity";
import { testHelper, type TestUser } from "../utils/integration-test-helper";

describe("AI scans (integration)", () => {
  let moderator: TestUser;
  let member: TestUser;
  let projectId: string;
  let base: string;

  // A finished analysis of a JavaScript project carries a js-sbom result.
  const analysis = async (
    status: AnalysisStatus,
    createdOn: Date,
    sbomPlugin: string | null = "js-sbom",
  ): Promise<Analysis> => {
    const saved = await testHelper
      .getDataSource()
      .getRepository(Analysis)
      .save({
        created_on: createdOn,
        config: {},
        stage: 0,
        status,
        steps: [],
        branch: "main",
        commit_hash: "abc123",
        project: { id: projectId },
        organization: { id: moderator.organization.id },
      } as unknown as Analysis);
    if (sbomPlugin) {
      await testHelper
        .getDataSource()
        .getRepository(Result)
        .save({
          analysis: saved,
          plugin: sbomPlugin,
          result: {} as never,
          created_on: createdOn,
        });
    }
    return saved;
  };

  beforeAll(async () => {
    process.env["AI_SCANS_PREVIEW"] = "true";
    await testHelper.setupTestApp();
  });
  afterAll(async () => {
    delete process.env["AI_SCANS_PREVIEW"];
    await testHelper.teardownTestApp();
  });

  beforeEach(async () => {
    process.env["AI_SCANS_PREVIEW"] = "true";
    await testHelper.cleanDatabase();
    moderator = await testHelper.createTestUser({
      email: "moderator@ai-scans.test",
      password: "ModeratorPassword123!",
      firstName: "Mo",
      lastName: "Derator",
      orgName: "AI Scan Org",
      role: MemberRole.MODERATOR,
    });
    member = await testHelper.createTestUser({
      email: "member@ai-scans.test",
      password: "MemberPassword123!",
      firstName: "Mem",
      lastName: "Ber",
      organization: moderator.organization,
      role: MemberRole.USER,
    });
    const created = await testHelper.makeAuthenticatedRequest(
      "POST",
      `/org/${moderator.organization.id}/projects`,
      moderator.accessToken,
      { name: "scanned", description: "" },
    );
    projectId = created.json().id;
    base = `/org/${moderator.organization.id}/projects/${projectId}/ai_scans`;
  });

  it("queues a companion scan at the latest finished analysis", async () => {
    await analysis(AnalysisStatus.COMPLETED, new Date(Date.now() - 60_000));
    const latest = await analysis(AnalysisStatus.COMPLETED, new Date());
    await analysis(AnalysisStatus.REQUESTED, new Date(Date.now() + 1000));

    const res = await testHelper.makeAuthenticatedRequest(
      "POST",
      base,
      moderator.accessToken,
      { mode: "companion" },
    );
    expect(res.statusCode).toBe(201);
    const scan = await testHelper
      .getDataSource()
      .getRepository(AiScan)
      .findOneOrFail({
        where: { id: res.json().id },
        relations: { analysis: true },
      });
    expect(scan.status).toBe("queued");
    expect(scan.analysis?.id).toBe(latest.id);
    expect(scan.step_seq).toBe(0);
  });

  it("lists and reads scans for members", async () => {
    await analysis(AnalysisStatus.COMPLETED, new Date());
    const { id } = (
      await testHelper.makeAuthenticatedRequest(
        "POST",
        base,
        moderator.accessToken,
        {
          mode: "companion",
        },
      )
    ).json();

    const list = await testHelper.makeAuthenticatedRequest(
      "GET",
      base,
      member.accessToken,
    );
    expect(list.statusCode).toBe(200);
    expect(list.json().data).toHaveLength(1);

    const one = await testHelper.makeAuthenticatedRequest(
      "GET",
      `${base}/${id}`,
      member.accessToken,
    );
    expect(one.statusCode).toBe(200);
    expect(one.json().data).toMatchObject({
      id,
      mode: "companion",
      status: "queued",
    });
    expect(one.json().data).not.toHaveProperty("source_sha256");
  });

  it("refuses a start from a USER", async () => {
    await analysis(AnalysisStatus.COMPLETED, new Date());
    const res = await testHelper.makeAuthenticatedRequest(
      "POST",
      base,
      member.accessToken,
      {
        mode: "companion",
      },
    );
    expect(res.statusCode).toBe(403);
  });

  it("asks for an analysis first when none finished", async () => {
    await analysis(AnalysisStatus.FAILED, new Date());
    const res = await testHelper.makeAuthenticatedRequest(
      "POST",
      base,
      moderator.accessToken,
      {
        mode: "companion",
      },
    );
    expect(res.statusCode).toBe(409);
    expect(res.json().error_code).toBe("NoFinishedAnalysis");
  });

  it("refuses a project that is not JavaScript or TypeScript", async () => {
    await analysis(AnalysisStatus.COMPLETED, new Date(), "php-sbom");
    const res = await testHelper.makeAuthenticatedRequest(
      "POST",
      base,
      moderator.accessToken,
      { mode: "companion" },
    );
    expect(res.statusCode).toBe(409);
    expect(res.json().error_code).toBe("NotJavaScriptProject");
  });

  it("refuses unattended mode until it ships", async () => {
    await analysis(AnalysisStatus.COMPLETED, new Date());
    const res = await testHelper.makeAuthenticatedRequest(
      "POST",
      base,
      moderator.accessToken,
      {
        mode: "unattended",
      },
    );
    expect(res.statusCode).toBe(400);
  });

  it("hides everything while the preview is off", async () => {
    delete process.env["AI_SCANS_PREVIEW"];
    const res = await testHelper.makeAuthenticatedRequest(
      "GET",
      base,
      moderator.accessToken,
    );
    expect(res.statusCode).toBe(403);
    expect(res.json().error_code).toBe("AiScansNotEnabled");
  });

  it("returns 404 for a scan of another project", async () => {
    const res = await testHelper.makeAuthenticatedRequest(
      "GET",
      `${base}/00000000-0000-4000-8000-000000000000`,
      member.accessToken,
    );
    expect(res.statusCode).toBe(404);
  });
});
