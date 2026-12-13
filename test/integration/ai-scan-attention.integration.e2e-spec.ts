import { MemberRole } from "../../src/base_modules/organizations/memberships/orgMembership.types";
import { AiScanSweep } from "../../src/codeclarity_modules/ai_scans/ai-scan-sweep";
import { createProject } from "../utils/deletion-fixtures";
import { testHelper, type TestUser } from "../utils/integration-test-helper";

// A triage checkpoint with one hypothesis, as the service stores it.
const TRIAGE_VIEW = {
  seq: 1,
  kind: "triage",
  items: [{ id: "H1", type: "hypothesis", summary: "Admin route" }],
  slices: [],
  catalog: ["injection"],
  progress: {},
};
const WAITING_SINCE = "2026-11-02T10:00:00.000Z";

describe("Getting the starter's attention at a checkpoint (integration)", () => {
  let owner: TestUser;
  let starter: TestUser;
  let teammate: TestUser;
  let projectId: string;
  let base: string;
  let scanId: string;
  let checkpointId: string;

  const query = (sql: string, params: unknown[] = []): Promise<any[]> =>
    testHelper.getDataSource().query(sql, params);

  // Inserts a notification for one user, as the service or the notifier does.
  async function notify(
    userId: string,
    contentType: string,
    content: Record<string, unknown>,
  ): Promise<void> {
    const [n] = await query(
      `INSERT INTO notification (title, description, content, type, content_type)
       VALUES ('t', 'd', $1, 'info', $2) RETURNING id`,
      [JSON.stringify(content), contentType],
    );
    await query(
      `INSERT INTO notification_users_user ("notificationId", "userId") VALUES ($1, $2)`,
      [n.id, userId],
    );
  }

  async function notificationTypes(user: TestUser): Promise<string[]> {
    const res = await testHelper.makeAuthenticatedRequest(
      "GET",
      "/notifications",
      user.accessToken,
    );
    expect(res.statusCode).toBe(200);
    return res
      .json()
      .data.map((n: { content_type: string }) => n.content_type)
      .sort();
  }

  // A scan waiting at a checkpoint, with the notification the service sent its starter.
  async function waitingScan(
    orgId: string,
    project: string,
    user: TestUser,
  ): Promise<{ scan: string; checkpoint: string }> {
    const [s] = await query(
      `INSERT INTO ai_scan (mode, status, step_seq, created_on, "organizationId", "projectId", "createdById")
       VALUES ('companion', 'waiting_for_user', 3, now(), $1, $2, $3) RETURNING id`,
      [orgId, project, user.user.id],
    );
    const [cp] = await query(
      `INSERT INTO ai_scan_checkpoint (seq, kind, status, view, created_on, "scanId")
       VALUES (1, 'triage', 'waiting', $1, $2, $3) RETURNING id`,
      [JSON.stringify(TRIAGE_VIEW), WAITING_SINCE, s.id],
    );
    await notify(user.user.id, "ai_scan_checkpoint", {
      organization_id: orgId,
      project_id: project,
      ai_scan_id: s.id,
      checkpoint_id: cp.id,
      kind: "triage",
    });
    return { scan: s.id, checkpoint: cp.id };
  }

  const answer = (user: TestUser) =>
    testHelper.makeAuthenticatedRequest(
      "POST",
      `${base}/${scanId}/checkpoints/${checkpointId}/answer`,
      user.accessToken,
      {
        decision: {
          kind: "triage",
          accept: ["H1"],
          marks: { H1: "suggested" },
        },
        decision_ms: 1000,
        why_count: 0,
      },
    );

  beforeAll(async () => {
    await testHelper.setupTestApp();
  });
  afterAll(async () => {
    await testHelper.teardownTestApp();
  });

  beforeEach(async () => {
    await testHelper.cleanDatabase();
    owner = await testHelper.createTestUser({
      email: "owner@ai-attention.test",
      orgName: "Attention Org",
      role: MemberRole.OWNER,
    });
    starter = await testHelper.createTestUser({
      email: "starter@ai-attention.test",
      organization: owner.organization,
      role: MemberRole.MODERATOR,
    });
    teammate = await testHelper.createTestUser({
      email: "teammate@ai-attention.test",
      organization: starter.organization,
      role: MemberRole.MODERATOR,
    });
    projectId = await createProject(starter, "shop");
    base = `/org/${starter.organization.id}/projects/${projectId}/ai_scans`;
    ({ scan: scanId, checkpoint: checkpointId } = await waitingScan(
      starter.organization.id,
      projectId,
      starter,
    ));
    await notify(starter.user.id, "vuln_summary", { project_id: projectId });
  });

  it("removes the starter's checkpoint notification when a teammate answers", async () => {
    expect(await notificationTypes(starter)).toEqual([
      "ai_scan_checkpoint",
      "vuln_summary",
    ]);

    expect((await answer(teammate)).statusCode).toBe(201);

    expect(await notificationTypes(starter)).toEqual(["vuln_summary"]);
  });

  it("refuses an answer to a checkpoint its stopped scan left unanswered", async () => {
    await query(`UPDATE ai_scan SET status = 'stopped' WHERE id = $1`, [
      scanId,
    ]);
    await query(
      `UPDATE ai_scan_checkpoint SET status = 'unanswered' WHERE id = $1`,
      [checkpointId],
    );

    const res = await answer(teammate);

    expect(res.statusCode).toBe(409);
    expect(res.json().error_code).toBe("AiScanNotActive");
  });

  it("lists a waiting scan with when it started waiting and whether you started it", async () => {
    const list = async (user: TestUser) =>
      (
        await testHelper.makeAuthenticatedRequest("GET", base, user.accessToken)
      ).json().data;

    expect(await list(starter)).toEqual([
      expect.objectContaining({
        id: scanId,
        waiting_since: WAITING_SINCE,
        started_by_me: true,
      }),
    ]);
    const one = await testHelper.makeAuthenticatedRequest(
      "GET",
      `${base}/${scanId}`,
      teammate.accessToken,
    );
    expect(one.json().data).toMatchObject({
      waiting_since: WAITING_SINCE,
      started_by_me: false,
    });

    expect((await answer(teammate)).statusCode).toBe(201);
    expect(await list(starter)).toEqual([
      expect.objectContaining({ waiting_since: null, started_by_me: true }),
    ]);
  });

  it("tells the starter why a scan left waiting 30 days was stopped", async () => {
    await query(
      `UPDATE ai_scan SET status = 'stopped', stop_reason = 'No answer for 30 days.', ended_on = now() WHERE id = $1`,
      [scanId],
    );
    await query(
      `UPDATE ai_scan_checkpoint SET status = 'unanswered' WHERE id = $1`,
      [checkpointId],
    );
    await query(
      `DELETE FROM notification WHERE content_type = 'ai_scan_checkpoint'`,
    );

    await testHelper.getApp().get(AiScanSweep).sweep();

    const res = await testHelper.makeAuthenticatedRequest(
      "GET",
      "/notifications",
      starter.accessToken,
    );
    const ended = res
      .json()
      .data.filter(
        (n: { content_type: string }) => n.content_type === "ai_scan_finished",
      );
    expect(ended).toEqual([
      expect.objectContaining({
        title: "AI scan stopped",
        description:
          "The AI scan of shop stopped: No answer for 30 days. 0 findings to review.",
      }),
    ]);
    expect(await notificationTypes(teammate)).toEqual([]);
  });

  describe("deletion", () => {
    // AI scan notifications left, by content type.
    const aiScanNotifications = async (): Promise<string[]> =>
      (
        await query(
          `SELECT content_type FROM notification WHERE content_type LIKE 'ai_scan_%' ORDER BY content_type`,
        )
      ).map((r) => r.content_type as string);

    beforeEach(async () => {
      await notify(starter.user.id, "ai_scan_finished", {
        organization_id: starter.organization.id,
        project_id: projectId,
        ai_scan_id: scanId,
      });
    });

    it("deleting a project removes its scans' notifications and keeps the rest", async () => {
      const res = await testHelper.makeAuthenticatedRequest(
        "DELETE",
        `/org/${starter.organization.id}/projects/${projectId}`,
        owner.accessToken,
      );

      expect(res.statusCode).toBe(200);
      expect(await aiScanNotifications()).toEqual([]);
      expect(await notificationTypes(starter)).toEqual(["vuln_summary"]);
    });

    it("deleting an organization removes the notifications of its scans on a shared project", async () => {
      const other = await testHelper.createTestUser({
        email: "other@ai-attention.test",
        orgName: "Other Org",
        role: MemberRole.OWNER,
      });
      const shared = await createProject(other, "shared");
      await query(
        `INSERT INTO organization_projects_project ("organizationId", "projectId") VALUES ($1, $2)`,
        [starter.organization.id, shared],
      );
      await waitingScan(starter.organization.id, shared, starter);
      // The other organization's scan on the shared project keeps its notification.
      await waitingScan(other.organization.id, shared, other);

      const res = await testHelper.makeAuthenticatedRequest(
        "DELETE",
        `/org/${starter.organization.id}`,
        owner.accessToken,
      );

      expect(res.statusCode).toBe(200);
      expect(await aiScanNotifications()).toEqual(["ai_scan_checkpoint"]);
      expect(await notificationTypes(other)).toEqual(["ai_scan_checkpoint"]);
    });
  });
});
