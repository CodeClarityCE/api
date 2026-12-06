import {
  Analysis,
  AnalysisStatus,
} from "../../src/base_modules/analyses/analysis.entity";
import { MemberRole } from "../../src/base_modules/organizations/memberships/orgMembership.types";
import { Organization } from "../../src/base_modules/organizations/organization.entity";
import { AiScan } from "../../src/codeclarity_modules/ai_scans/ai-scan.entity";
import {
  AiScanMode,
  AiScanStatus,
} from "../../src/codeclarity_modules/ai_scans/ai-scans.types";
import { Result } from "../../src/codeclarity_modules/results/result.entity";
import { addAiScanEndpoint } from "../utils/ai-scan-endpoint";
import { testHelper, type TestUser } from "../utils/integration-test-helper";

describe("AI scan queue and limits (integration)", () => {
  let moderator: TestUser;
  let orgId: string;
  let endpointId: string;

  const scans = () => testHelper.getDataSource().getRepository(AiScan);

  const finishedAnalysis = async (
    projectId: string,
    commit: string,
    createdOn: Date,
  ): Promise<void> => {
    const analysis = await testHelper
      .getDataSource()
      .getRepository(Analysis)
      .save({
        created_on: createdOn,
        config: {},
        stage: 0,
        status: AnalysisStatus.COMPLETED,
        steps: [],
        branch: "main",
        commit_hash: commit,
        project: { id: projectId },
        organization: { id: orgId },
      } as unknown as Analysis);
    await testHelper
      .getDataSource()
      .getRepository(Result)
      .save({
        analysis,
        plugin: "js-sbom",
        result: {} as never,
        created_on: createdOn,
      });
  };

  // A JavaScript project with a finished analysis at the given commit.
  const project = async (name: string, commit = "abc123"): Promise<string> => {
    const created = await testHelper.makeAuthenticatedRequest(
      "POST",
      `/org/${orgId}/projects`,
      moderator.accessToken,
      { name, description: "" },
    );
    const projectId = created.json().id as string;
    await finishedAnalysis(projectId, commit, new Date());
    return projectId;
  };

  const start = (projectId: string) =>
    testHelper.makeAuthenticatedRequest(
      "POST",
      `/org/${orgId}/projects/${projectId}/ai_scans`,
      moderator.accessToken,
      { mode: "companion", endpoint_id: endpointId },
    );

  beforeAll(async () => {
    await testHelper.setupTestApp();
  });
  afterAll(async () => {
    await testHelper.teardownTestApp();
  });

  beforeEach(async () => {
    await testHelper.cleanDatabase();
    moderator = await testHelper.createTestUser({
      email: "moderator@ai-scan-queue.test",
      password: "ModeratorPassword123!",
      firstName: "Mo",
      lastName: "Derator",
      orgName: "AI Scan Queue Org",
      role: MemberRole.MODERATOR,
    });
    orgId = moderator.organization.id;
    await testHelper
      .getDataSource()
      .getRepository(Organization)
      .update(orgId, { ai_scans_enabled: true });
    endpointId = (await addAiScanEndpoint(orgId)).id;
  });

  it("refuses a second scan of a project with an active one, naming it", async () => {
    const projectId = await project("busy");
    const first = (await start(projectId)).json().id as string;
    await scans().update(first, { status: AiScanStatus.WAITING_FOR_USER });

    const res = await start(projectId);

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({
      error_code: "AiScanProjectBusy",
      active_scans: [
        { id: first, project_id: projectId, status: "waiting_for_user" },
      ],
    });
  });

  it("refuses a start past the organization's active scans, naming them", async () => {
    const a = await project("alpha");
    const b = await project("beta");
    const first = (await start(a)).json().id as string;
    const second = (await start(b)).json().id as string;
    await scans().update(second, { status: AiScanStatus.RUNNING });

    const res = await start(await project("gamma"));

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({
      error_code: "AiScanOrgLimitReached",
      active_scans: [
        { id: first, project_name: "alpha", status: "queued" },
        { id: second, project_name: "beta", status: "running" },
      ],
    });
  });

  it("takes the organization limit from AI_SCAN_MAX_ACTIVE_PER_ORG", async () => {
    process.env["AI_SCAN_MAX_ACTIVE_PER_ORG"] = "3";
    try {
      await start(await project("alpha"));
      await start(await project("beta"));
      expect((await start(await project("gamma"))).statusCode).toBe(201);
      expect((await start(await project("delta"))).statusCode).toBe(409);
    } finally {
      delete process.env["AI_SCAN_MAX_ACTIVE_PER_ORG"];
    }
  });

  it("counts only active scans toward the limits", async () => {
    const projectId = await project("again");
    const first = (await start(projectId)).json().id as string;
    await scans().update(first, { status: AiScanStatus.FINISHED });
    await start(await project("other"));

    expect((await start(projectId)).statusCode).toBe(201);
  });

  it("shows a queued scan's place among every organization's queued scans", async () => {
    const other = await testHelper.createTestUser({
      email: "other@ai-scan-queue.test",
      password: "OtherPassword123!",
      orgName: "Other Org",
      role: MemberRole.ADMIN,
    });
    const otherProject = await testHelper.makeAuthenticatedRequest(
      "POST",
      `/org/${other.organization.id}/projects`,
      other.accessToken,
      { name: "theirs", description: "" },
    );
    await scans().save({
      organization: { id: other.organization.id },
      project: { id: otherProject.json().id as string },
      mode: AiScanMode.COMPANION,
      status: AiScanStatus.QUEUED,
      created_on: new Date(Date.now() - 60_000),
    });
    const running = await project("running");
    const runningId = (await start(running)).json().id as string;
    await scans().update(runningId, { status: AiScanStatus.RUNNING });
    const queued = await project("queued");
    const queuedId = (await start(queued)).json().id as string;

    const list = await testHelper.makeAuthenticatedRequest(
      "GET",
      `/org/${orgId}/projects/${queued}/ai_scans`,
      moderator.accessToken,
    );
    const one = await testHelper.makeAuthenticatedRequest(
      "GET",
      `/org/${orgId}/projects/${running}/ai_scans/${runningId}`,
      moderator.accessToken,
    );

    expect(list.json().data[0]).toMatchObject({
      id: queuedId,
      queue_position: 2,
    });
    expect(one.json().data.queue_position).toBeNull();
  });

  describe("earlier run of the commit", () => {
    const earlier = (projectId: string) =>
      testHelper.makeAuthenticatedRequest(
        "GET",
        `/org/${orgId}/projects/${projectId}/ai_scans/earlier_run`,
        moderator.accessToken,
      );

    it("names the latest finished scan of the commit a new scan would read", async () => {
      const projectId = await project("rescanned", "c0ffee");
      const id = (await start(projectId)).json().id as string;
      const ended = new Date("2026-11-20T10:00:00Z");
      await scans().update(id, {
        status: AiScanStatus.FINISHED,
        ended_on: ended,
      });

      const res = await earlier(projectId);

      expect(res.statusCode).toBe(200);
      expect(res.json().data).toEqual({
        scan_id: id,
        ended_on: ended.toISOString(),
        endpoint_name: "Lab Ollama",
      });
    });

    it("is null when the commit has no finished scan", async () => {
      const projectId = await project("fresh", "c0ffee");
      const id = (await start(projectId)).json().id as string;
      await scans().update(id, { status: AiScanStatus.STOPPED });

      const res = await earlier(projectId);

      expect(res.statusCode).toBe(200);
      expect(res.json().data).toBeNull();
    });

    it("ignores finished scans of an older commit", async () => {
      const projectId = await project("moved on", "0ld");
      const id = (await start(projectId)).json().id as string;
      await scans().update(id, {
        status: AiScanStatus.FINISHED,
        ended_on: new Date(),
      });
      await finishedAnalysis(projectId, "n3w", new Date(Date.now() + 1000));

      expect((await earlier(projectId)).json().data).toBeNull();
    });
  });
});
