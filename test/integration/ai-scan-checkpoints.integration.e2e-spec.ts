import { Analysis } from "../../src/base_modules/analyses/analysis.entity";
import { MemberRole } from "../../src/base_modules/organizations/memberships/orgMembership.types";
import { AiScan } from "../../src/codeclarity_modules/ai_scans/ai-scan.entity";
import { AiScanCheckpoint } from "../../src/codeclarity_modules/ai_scans/ai-scan-checkpoint.entity";
import { AiScanHypothesis } from "../../src/codeclarity_modules/ai_scans/ai-scan-hypothesis.entity";
import { AiScanSlice } from "../../src/codeclarity_modules/ai_scans/ai-scan-slice.entity";
import {
  AiScanStepPublisher,
  type InMemoryAiScanStepPublisher,
} from "../../src/codeclarity_modules/ai_scans/ai-scan-step-publisher";
import {
  AiScanCheckpointStatus,
  AiScanStatus,
} from "../../src/codeclarity_modules/ai_scans/ai-scans.types";
import { testHelper, type TestUser } from "../utils/integration-test-helper";

// A triage checkpoint as the service stores it.
const TRIAGE_VIEW = {
  seq: 2,
  kind: "triage",
  items: [
    {
      id: "H1",
      type: "hypothesis",
      summary: "Admin route skips the role check",
      slice: "S1",
      focus: "broken-access-control",
      suggestion: { action: "accept", rule: "picked" },
    },
    { id: "H2", type: "hypothesis", summary: "Login has no rate limit" },
  ],
  slices: [{ id: "S1", title: "HTTP server" }],
  catalog: ["injection", "xss", "broken-access-control", "authentication"],
  progress: { hypothesesLeft: 2, pass: 0, passMax: 12 },
};

describe("AI scan checkpoints (integration)", () => {
  let moderator: TestUser;
  let member: TestUser;
  let base: string;
  let scanId: string;
  let checkpointId: string;

  const published = (): InMemoryAiScanStepPublisher =>
    testHelper
      .getApp()
      .get<AiScanStepPublisher, InMemoryAiScanStepPublisher>(
        AiScanStepPublisher,
      );
  const scans = () => testHelper.getDataSource().getRepository(AiScan);
  const checkpoints = () =>
    testHelper.getDataSource().getRepository(AiScanCheckpoint);
  const answer = (body: unknown, token = moderator.accessToken) =>
    testHelper.makeAuthenticatedRequest(
      "POST",
      `${base}/${scanId}/checkpoints/${checkpointId}/answer`,
      token,
      body,
    );

  const skip = (key: string, skipped: unknown, token = moderator.accessToken) =>
    testHelper.makeAuthenticatedRequest(
      "PUT",
      `${base}/${scanId}/hypotheses/${key}/skip`,
      token,
      { skipped },
    );
  const hypotheses = () =>
    testHelper.getDataSource().getRepository(AiScanHypothesis);
  const skipOf = async (key: string) => {
    const h = await hypotheses().findOneOrFail({
      where: { scan: { id: scanId }, key },
      relations: { skipped_by: true },
    });
    return { on: h.skipped_on, by: h.skipped_by?.id ?? null };
  };
  // Hypotheses of one slice as the service writes them, by key.
  const saveHypotheses = async (rows: Record<string, object>) => {
    const slice = await testHelper
      .getDataSource()
      .getRepository(AiScanSlice)
      .save({
        scan: { id: scanId },
        key: "S1",
        kind: "edge",
        title: "HTTP server",
        kept: true,
        source: "recon",
        created_on: new Date(),
      } as unknown as AiScanSlice);
    await hypotheses().save(
      Object.entries(rows).map(
        ([key, rest]) =>
          ({
            scan: { id: scanId },
            slice: { id: slice.id },
            key,
            focus: "authentication",
            summary: `Summary of ${key}`,
            severity: "high",
            likelihood: 0.8,
            status: "proposed",
            created_on: new Date(),
            ...rest,
          }) as unknown as AiScanHypothesis,
      ),
    );
  };

  beforeAll(async () => {
    await testHelper.setupTestApp();
  });
  afterAll(async () => {
    await testHelper.teardownTestApp();
  });

  // A scan waiting at a triage checkpoint, as the service leaves it.
  beforeEach(async () => {
    published().published.length = 0;
    await testHelper.cleanDatabase();
    moderator = await testHelper.createTestUser({
      email: "moderator@ai-checkpoints.test",
      password: "ModeratorPassword123!",
      firstName: "Mo",
      lastName: "Derator",
      orgName: "AI Checkpoint Org",
      role: MemberRole.MODERATOR,
    });
    member = await testHelper.createTestUser({
      email: "member@ai-checkpoints.test",
      password: "MemberPassword123!",
      firstName: "Mem",
      lastName: "Ber",
      organization: moderator.organization,
      role: MemberRole.USER,
    });
    const orgId = moderator.organization.id;
    const projectId = (
      await testHelper.makeAuthenticatedRequest(
        "POST",
        `/org/${orgId}/projects`,
        moderator.accessToken,
        { name: "scanned", description: "" },
      )
    ).json().id as string;
    base = `/org/${orgId}/projects/${projectId}/ai_scans`;
    const analysis = await testHelper
      .getDataSource()
      .getRepository(Analysis)
      .save({
        created_on: new Date(),
        config: {},
        stage: 0,
        status: "completed",
        steps: [],
        branch: "main",
        commit_hash: "abc123",
        project: { id: projectId },
        organization: { id: orgId },
      } as unknown as Analysis);
    const scan = await scans().save(
      scans().create({
        organization: { id: orgId },
        project: { id: projectId },
        analysis: { id: analysis.id },
        created_by: { id: moderator.user.id },
        mode: "companion" as AiScan["mode"],
        status: AiScanStatus.WAITING_FOR_USER,
        step_seq: 7,
        next_step: null,
        stage: "checkpoint:triage",
        step_attempt: 1,
        created_on: new Date(),
        started_on: new Date(),
      }),
    );
    scanId = scan.id;
    const cp = await checkpoints().save(
      checkpoints().create({
        scan: { id: scanId },
        seq: 2,
        kind: "triage",
        status: AiScanCheckpointStatus.WAITING,
        view: TRIAGE_VIEW,
        created_on: new Date(),
      }),
    );
    checkpointId = cp.id;
  });

  it("lists a scan's checkpoints with their views for members", async () => {
    const res = await testHelper.makeAuthenticatedRequest(
      "GET",
      `${base}/${scanId}/checkpoints`,
      member.accessToken,
    );
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual([
      expect.objectContaining({
        id: checkpointId,
        seq: 2,
        kind: "triage",
        status: "waiting",
        view: TRIAGE_VIEW,
      }),
    ]);
  });

  it("lists the hypotheses so far for members, in number order", async () => {
    await saveHypotheses({
      H10: { severity: null, detail: { confidence: "" } },
      H2: { detail: { confidence: "high", reason: "not for this list" } },
      H3: {
        status: "picked",
        detail: {
          confidence: "high",
          queue: 2,
          passes: 0,
          stop: "",
          reason: "No guard",
        },
      },
      H4: {
        status: "stopped",
        detail: {
          confidence: "high",
          queue: 0,
          passes: 3,
          stop: "user-skipped",
        },
        skipped_on: new Date("2026-12-08T09:00:00Z"),
        skipped_by: { id: moderator.user.id },
      },
    });

    const res = await testHelper.makeAuthenticatedRequest(
      "GET",
      `${base}/${scanId}/hypotheses`,
      member.accessToken,
    );
    expect(res.statusCode).toBe(200);
    const shared = {
      focus: "authentication",
      status: "proposed",
      slice: { key: "S1", title: "HTTP server" },
      reason: null,
      queue: null,
      passes: 0,
      stop: null,
      skipped_on: null,
      skipped_by: null,
    };
    expect(res.json().data).toEqual([
      {
        ...shared,
        key: "H2",
        summary: "Summary of H2",
        severity: "high",
        confidence: "high",
      },
      {
        ...shared,
        key: "H3",
        summary: "Summary of H3",
        severity: "high",
        confidence: "high",
        status: "picked",
        reason: "No guard",
        queue: 2,
      },
      {
        ...shared,
        key: "H4",
        summary: "Summary of H4",
        severity: "high",
        confidence: "high",
        status: "stopped",
        passes: 3,
        stop: "user-skipped",
        skipped_on: "2026-12-08T09:00:00.000Z",
        skipped_by: { id: moderator.user.id, name: "Mo Derator" },
      },
      {
        ...shared,
        key: "H10",
        summary: "Summary of H10",
        severity: null,
        confidence: null,
      },
    ]);
  });

  it("skips a queued or running hypothesis and takes it back", async () => {
    await saveHypotheses({
      H1: { status: "iterating" },
      H2: { status: "picked" },
    });
    await scans().update(scanId, { status: AiScanStatus.RUNNING });
    for (const key of ["H1", "H2"]) {
      expect((await skip(key, true)).statusCode).toBe(200);
      const first = await skipOf(key);
      expect(first).toEqual({ on: expect.any(Date), by: moderator.user.id });
      // Asking again keeps the first time.
      expect((await skip(key, true)).statusCode).toBe(200);
      expect(await skipOf(key)).toEqual(first);
      expect((await skip(key, false)).statusCode).toBe(200);
      expect(await skipOf(key)).toEqual({ on: null, by: null });
    }
  });

  it("refuses a skip that cannot take effect, or from someone who may not", async () => {
    await saveHypotheses({
      H1: { status: "picked" },
      H2: { status: "stopped" },
      H3: { status: "not-picked" },
      H4: { status: "stopped", skipped_on: new Date() },
    });
    await scans().update(scanId, { status: AiScanStatus.RUNNING });
    expect((await skip("H1", true, member.accessToken)).statusCode).toBe(403);
    expect((await skip("H1", "yes")).statusCode).toBe(400);
    expect((await skip("H9", true)).statusCode).toBe(404);
    for (const [key, skipped] of [
      ["H2", true],
      ["H3", true],
      ["H4", false],
    ] as const) {
      const res = await skip(key, skipped);
      expect(res.statusCode).toBe(409);
      expect(res.json().error_code).toBe("AiScanHypothesisNotQueued");
    }
    await scans().update(scanId, { status: AiScanStatus.STOPPED });
    const ended = await skip("H1", true);
    expect(ended.statusCode).toBe(409);
    expect(ended.json().error_code).toBe("AiScanNotActive");
    expect(await skipOf("H1")).toEqual({ on: null, by: null });
  });

  it("lists who answered each checkpoint, and nobody for the service's own answers", async () => {
    const decision = { kind: "triage", accept: ["H1"], marks: { H1: "typed" } };
    expect(
      (await answer({ decision, decision_ms: 900, why_count: 1 })).statusCode,
    ).toBe(201);
    await checkpoints().save(
      checkpoints().create({
        scan: { id: scanId },
        seq: 1,
        kind: "recon",
        status: AiScanCheckpointStatus.ANSWERED,
        view: { ...TRIAGE_VIEW, seq: 1, kind: "recon", items: [] },
        decision: { kind: "recon" },
        answered_on: new Date(),
        created_on: new Date(),
      }),
    );

    const res = await testHelper.makeAuthenticatedRequest(
      "GET",
      `${base}/${scanId}/checkpoints`,
      member.accessToken,
    );
    expect(res.statusCode).toBe(200);
    const [own, answered] = res.json().data;
    expect(own).toMatchObject({ seq: 1, answered_by: null });
    expect(answered).toMatchObject({
      seq: 2,
      status: "answered",
      decision,
      answered_by: { id: moderator.user.id, name: "Mo Derator" },
    });
    expect(Object.keys(answered.answered_by)).toEqual(["id", "name"]);
    expect(answered.answered_on).toEqual(expect.any(String));
  });

  it("stores the decision with its marks and leaves the apply step to admission", async () => {
    const decision = {
      kind: "triage",
      accept: ["H1"],
      reject: ["H2"],
      add: [
        {
          sliceId: "S1",
          attackFocus: "xss",
          reason: "The admin page echoes the name",
        },
      ],
      guidance: [
        { target: { kind: "hypothesis", id: "H1" }, text: "Check jobs too" },
      ],
      marks: {
        H1: "suggested",
        H2: "typed",
        "add:0": "typed",
        "guidance:0": "typed",
      },
    };
    const res = await answer({ decision, decision_ms: 4200, why_count: 2 });
    expect(res.statusCode).toBe(201);

    const cp = await checkpoints().findOneOrFail({
      where: { id: checkpointId },
      relations: { answered_by: true },
    });
    expect(cp).toMatchObject({
      status: "answered",
      decision,
      decision_ms: 4200,
      why_count: 2,
    });
    expect(cp.answered_by?.id).toBe(moderator.user.id);
    expect(cp.answered_on).not.toBeNull();

    const scan = await scans().findOneByOrFail({ id: scanId });
    // Queued again, so the service resumes it only when its endpoint has room.
    expect(scan).toMatchObject({
      status: "queued",
      step_seq: 8,
      next_step: { kind: "apply", checkpointId },
      stage: "apply",
      step_attempt: 0,
    });
    expect(scan.started_on).not.toBeNull();
    expect(published().published).toHaveLength(0);
  });

  it("gives an answered scan waiting for a slot the stop step when stopped", async () => {
    const decision = {
      kind: "triage",
      accept: ["H1"],
      marks: { H1: "suggested" },
    };
    expect(
      (await answer({ decision, decision_ms: 1, why_count: 0 })).statusCode,
    ).toBe(201);
    const stop = await testHelper.makeAuthenticatedRequest(
      "POST",
      `${base}/${scanId}/stop`,
      moderator.accessToken,
    );
    expect(stop.statusCode).toBe(201);
    expect(await scans().findOneByOrFail({ id: scanId })).toMatchObject({
      status: "running",
      step_seq: 9,
      next_step: { kind: "stop" },
      stop_requested: true,
    });
    expect(published().published).toEqual([{ scanId, seq: 9 }]);
  });

  it("refuses a decision without marks, or without a mark for each decided item", async () => {
    const none = await answer({
      decision: { kind: "triage", accept: ["H1"] },
      decision_ms: 10,
      why_count: 0,
    });
    expect(none.statusCode).toBe(400);
    expect(none.json().decision_errors).toEqual(["marks are required"]);

    const partial = await answer({
      decision: {
        kind: "triage",
        accept: ["H1"],
        reject: ["H2"],
        add: [{ sliceId: "S1", attackFocus: "xss", reason: "Echoes the name" }],
        guidance: [
          { target: { kind: "hypothesis", id: "H1" }, text: "Check jobs" },
        ],
        marks: { H1: "suggested" },
      },
      decision_ms: 10,
      why_count: 0,
    });
    expect(partial.statusCode).toBe(400);
    expect(partial.json().decision_errors).toEqual([
      "missing mark for H2",
      "missing mark for add:0",
      "missing mark for guidance:0",
    ]);
  });

  it("refuses a decision that names what the checkpoint did not show", async () => {
    const res = await answer({
      decision: {
        kind: "triage",
        accept: ["H1", "H7"],
        reject: ["H1"],
        add: [{ sliceId: "S9", attackFocus: "telepathy", reason: "" }],
        marks: { H1: "guessed" },
      },
      decision_ms: 10,
      why_count: 0,
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({
      error_code: "InvalidCheckpointDecision",
      decision_errors: [
        "unknown hypothesis H7",
        "hypothesis H1 is both accepted and rejected",
        "unknown slice S9",
        "attack focus telepathy is not in the catalog",
        "an added hypothesis needs a reason",
        "mark of H1 must be suggested or typed",
        "missing mark for H7",
        "missing mark for add:0",
      ],
    });
    expect(
      (await checkpoints().findOneByOrFail({ id: checkpointId })).status,
    ).toBe("waiting");
    expect(published().published).toHaveLength(0);
  });

  it("refuses a decision of another checkpoint kind", async () => {
    const res = await answer({
      decision: { kind: "iteration", action: "stop" },
      decision_ms: 10,
      why_count: 0,
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().decision_errors).toEqual([
      "a triage checkpoint got a iteration decision",
    ]);
  });

  it("says who answered first when two people answer", async () => {
    const decision = {
      kind: "triage",
      accept: ["H1"],
      marks: { H1: "suggested" },
    };
    expect(
      (await answer({ decision, decision_ms: 1, why_count: 0 })).statusCode,
    ).toBe(201);
    const second = await answer({ decision, decision_ms: 1, why_count: 0 });
    expect(second.statusCode).toBe(409);
    expect(second.json()).toMatchObject({
      error_code: "CheckpointAlreadyAnswered",
      answered_by: { id: moderator.user.id, name: "Mo Derator" },
    });
    expect(second.json().answered_on).toEqual(expect.any(String));
  });

  it("refuses an answer once the scan stopped, leaving the checkpoint waiting", async () => {
    await scans().update(scanId, { status: AiScanStatus.STOPPED });
    const res = await answer({
      decision: { kind: "triage", accept: ["H1"], marks: { H1: "typed" } },
      decision_ms: 1,
      why_count: 0,
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error_code).toBe("AiScanNotActive");
    expect(
      (await checkpoints().findOneByOrFail({ id: checkpointId })).status,
    ).toBe("waiting");
    expect(published().published).toHaveLength(0);
  });

  it("refuses a USER", async () => {
    const res = await answer(
      { decision: { kind: "triage" }, decision_ms: 1, why_count: 0 },
      member.accessToken,
    );
    expect(res.statusCode).toBe(403);
  });

  it("refuses a body without a decision", async () => {
    const res = await answer({ decision_ms: -1, why_count: 0 });
    expect(res.statusCode).toBe(400);
    expect(res.json().error_code).toBe("ValidationFailed");
  });
});
