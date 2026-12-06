import type { QueryDeepPartialEntity } from "typeorm/query-builder/QueryPartialEntity";

import {
  Analysis,
  AnalysisStatus,
} from "../../src/base_modules/analyses/analysis.entity";
import { MemberRole } from "../../src/base_modules/organizations/memberships/orgMembership.types";
import { Organization } from "../../src/base_modules/organizations/organization.entity";
import { AiScan } from "../../src/codeclarity_modules/ai_scans/ai-scan.entity";
import {
  AiScanStepPublisher,
  type InMemoryAiScanStepPublisher,
} from "../../src/codeclarity_modules/ai_scans/ai-scan-step-publisher";
import { AiScanStatus } from "../../src/codeclarity_modules/ai_scans/ai-scans.types";
import { Result } from "../../src/codeclarity_modules/results/result.entity";
import { addAiScanEndpoint } from "../utils/ai-scan-endpoint";
import { testHelper, type TestUser } from "../utils/integration-test-helper";

describe("AI scans (integration)", () => {
  let moderator: TestUser;
  let member: TestUser;
  let projectId: string;
  let base: string;
  let endpointId: string;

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
    await testHelper.setupTestApp();
  });
  afterAll(async () => {
    await testHelper.teardownTestApp();
  });

  beforeEach(async () => {
    await testHelper.cleanDatabase();
    moderator = await testHelper.createTestUser({
      email: "moderator@ai-scans.test",
      password: "ModeratorPassword123!",
      firstName: "Mo",
      lastName: "Derator",
      orgName: "AI Scan Org",
      role: MemberRole.MODERATOR,
    });
    await testHelper
      .getDataSource()
      .getRepository(Organization)
      .update(moderator.organization.id, { ai_scans_enabled: true });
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
    endpointId = (await addAiScanEndpoint(moderator.organization.id)).id;
  });

  it("queues a companion scan at the latest finished analysis", async () => {
    await analysis(AnalysisStatus.COMPLETED, new Date(Date.now() - 60_000));
    const latest = await analysis(AnalysisStatus.COMPLETED, new Date());
    await analysis(AnalysisStatus.REQUESTED, new Date(Date.now() + 1000));

    const res = await testHelper.makeAuthenticatedRequest(
      "POST",
      base,
      moderator.accessToken,
      { mode: "companion", endpoint_id: endpointId },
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
          endpoint_id: endpointId,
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
        endpoint_id: endpointId,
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
        endpoint_id: endpointId,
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
      { mode: "companion", endpoint_id: endpointId },
    );
    expect(res.statusCode).toBe(409);
    expect(res.json().error_code).toBe("NotJavaScriptProject");
  });

  it("queues an unattended scan", async () => {
    await analysis(AnalysisStatus.COMPLETED, new Date());
    const res = await testHelper.makeAuthenticatedRequest(
      "POST",
      base,
      moderator.accessToken,
      { mode: "unattended", endpoint_id: endpointId },
    );
    expect(res.statusCode).toBe(201);
    const scan = await testHelper
      .getDataSource()
      .getRepository(AiScan)
      .findOneByOrFail({ id: res.json().id });
    expect(scan.mode).toBe("unattended");
    expect(scan.status).toBe("queued");
  });

  it("refuses an unknown mode", async () => {
    await analysis(AnalysisStatus.COMPLETED, new Date());
    const res = await testHelper.makeAuthenticatedRequest(
      "POST",
      base,
      moderator.accessToken,
      { mode: "smoke", endpoint_id: endpointId },
    );
    expect(res.statusCode).toBe(400);
  });

  describe("stop", () => {
    const published = (): InMemoryAiScanStepPublisher =>
      testHelper
        .getApp()
        .get<AiScanStepPublisher, InMemoryAiScanStepPublisher>(
          AiScanStepPublisher,
        );
    const scans = () => testHelper.getDataSource().getRepository(AiScan);

    // A scan in the given state, as the service would have left it.
    const scanIn = async (
      fields: QueryDeepPartialEntity<AiScan>,
    ): Promise<string> => {
      await analysis(AnalysisStatus.COMPLETED, new Date());
      const res = await testHelper.makeAuthenticatedRequest(
        "POST",
        base,
        moderator.accessToken,
        { mode: "companion", endpoint_id: endpointId },
      );
      const id = res.json().id as string;
      if (Object.keys(fields).length > 0) await scans().update(id, fields);
      return id;
    };
    const stop = (id: string, token = moderator.accessToken) =>
      testHelper.makeAuthenticatedRequest("POST", `${base}/${id}/stop`, token);

    beforeEach(() => {
      published().published.length = 0;
    });

    it("ends a queued scan at once", async () => {
      const id = await scanIn({});
      const res = await stop(id);
      expect(res.statusCode).toBe(201);
      const scan = await scans().findOneOrFail({
        where: { id },
        relations: { stopped_by: true },
      });
      expect(scan.status).toBe("stopped");
      expect(scan.ended_on).not.toBeNull();
      expect(scan.stop_reason).toBe("Stopped by a user.");
      expect(scan.stopped_by?.id).toBe(moderator.user.id);
      expect(published().published).toHaveLength(0);
    });

    it("asks a running scan to stop and leaves the rest to the service", async () => {
      const id = await scanIn({
        status: AiScanStatus.RUNNING,
        step_seq: 3,
        next_step: { kind: "probe" },
      });
      expect((await stop(id)).statusCode).toBe(201);
      const scan = await scans().findOneByOrFail({ id });
      expect(scan).toMatchObject({
        status: "running",
        stop_requested: true,
        step_seq: 3,
        stop_reason: "Stopped by a user.",
      });
      expect(published().published).toHaveLength(0);
    });

    it("hands a waiting scan the stop step", async () => {
      const id = await scanIn({
        status: AiScanStatus.WAITING_FOR_USER,
        step_seq: 5,
        next_step: null,
        step_attempt: 2,
      });
      expect((await stop(id)).statusCode).toBe(201);
      const scan = await scans().findOneByOrFail({ id });
      expect(scan).toMatchObject({
        status: "running",
        step_seq: 6,
        next_step: { kind: "stop" },
        stage: "stop",
        stop_requested: true,
        step_attempt: 0,
      });
      expect(scan.heartbeat_at).not.toBeNull();
      expect(published().published).toEqual([{ scanId: id, seq: 6 }]);
    });

    it("refuses a scan that already ended", async () => {
      const id = await scanIn({ status: AiScanStatus.FINISHED });
      const res = await stop(id);
      expect(res.statusCode).toBe(409);
      expect(res.json().error_code).toBe("AiScanNotActive");
    });

    it("refuses a USER", async () => {
      const id = await scanIn({});
      expect((await stop(id, member.accessToken)).statusCode).toBe(403);
      expect((await scans().findOneByOrFail({ id })).status).toBe("queued");
    });

    it("shows why and how long a scan ran", async () => {
      const id = await scanIn({
        status: AiScanStatus.STOPPED,
        running_ms: 4000,
        stop_reason: "Time cap reached: 48 hours of running.",
        progress: { stage: "stop", probesDone: 2 },
      });
      const one = await testHelper.makeAuthenticatedRequest(
        "GET",
        `${base}/${id}`,
        member.accessToken,
      );
      expect(one.json().data).toMatchObject({
        running_ms: 4000,
        stop_reason: "Time cap reached: 48 hours of running.",
        progress: { stage: "stop", probesDone: 2 },
      });
      expect(one.json().data).not.toHaveProperty("step_attempt");
    });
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
