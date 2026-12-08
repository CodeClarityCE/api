import type { QueryRunner } from "typeorm";
import type { QueryDeepPartialEntity } from "typeorm/query-builder/QueryPartialEntity";

import {
  Analysis,
  AnalysisStatus,
} from "../../src/base_modules/analyses/analysis.entity";
import { MemberRole } from "../../src/base_modules/organizations/memberships/orgMembership.types";
import { AiScan } from "../../src/codeclarity_modules/ai_scans/ai-scan.entity";
import { AiScanEndpointKind } from "../../src/codeclarity_modules/ai_scans/ai-scan-endpoint.types";
import {
  AI_SCAN_START_LOCK,
  AiScanMode,
  AiScanStatus,
} from "../../src/codeclarity_modules/ai_scans/ai-scans.types";
import { Result } from "../../src/codeclarity_modules/results/result.entity";
import { addAiScanEndpoint } from "../utils/ai-scan-endpoint";
import { auditEntries, readAuditLog } from "../utils/audit-log";
import { testHelper, type TestUser } from "../utils/integration-test-helper";

const DAY = 24 * 60 * 60 * 1000;

describe("AI scans switch, roles and visibility (integration)", () => {
  let admin: TestUser;
  let moderator: TestUser;
  let member: TestUser;
  let projectId: string;
  let base: string;
  let endpointId: string;

  const scans = () => testHelper.getDataSource().getRepository(AiScan);

  // A finished analysis of a JavaScript project, so a start passes its checks.
  const finishedAnalysis = async (
    orgId = admin.organization.id,
    project = projectId,
  ): Promise<void> => {
    const saved = await testHelper
      .getDataSource()
      .getRepository(Analysis)
      .save({
        created_on: new Date(),
        config: {},
        stage: 0,
        status: AnalysisStatus.COMPLETED,
        steps: [],
        branch: "main",
        commit_hash: "abc123",
        project: { id: project },
        organization: { id: orgId },
      } as unknown as Analysis);
    await testHelper
      .getDataSource()
      .getRepository(Result)
      .save({
        analysis: saved,
        plugin: "js-sbom",
        result: {} as never,
        created_on: new Date(),
      });
  };

  const switchTo = (enabled: boolean, user = admin) =>
    testHelper.makeAuthenticatedRequest(
      "PATCH",
      `/org/${user.organization.id}/settings`,
      user.accessToken,
      { ai_scans_enabled: enabled },
    );

  const start = (
    token = moderator.accessToken,
    path = base,
    endpoint = endpointId,
  ) =>
    testHelper.makeAuthenticatedRequest("POST", path, token, {
      mode: "companion",
      endpoint_id: endpoint,
    });

  // A scan row as a start leaves it, then moved to the given state as the service would. Saved
  // directly, since a project or organization may not hold this many active scans through the API.
  const scanIn = async (
    fields: QueryDeepPartialEntity<AiScan> = {},
  ): Promise<string> => {
    const saved = await scans().save({
      organization: { id: admin.organization.id },
      project: { id: projectId },
      created_by: { id: moderator.user.id },
      mode: AiScanMode.COMPANION,
      endpoint_row: { id: endpointId },
      endpoint: {
        id: endpointId,
        name: "Lab Ollama",
        kind: AiScanEndpointKind.OLLAMA,
      },
      status: AiScanStatus.QUEUED,
      created_on: new Date(),
    });
    if (Object.keys(fields).length > 0) await scans().update(saved.id, fields);
    return saved.id;
  };

  const issueToken = async (): Promise<string> => {
    const res = await testHelper.makeAuthenticatedRequest(
      "POST",
      `/org/${admin.organization.id}/tokens`,
      admin.accessToken,
      {
        name: "ci",
        scope: "analyze",
        expires_on: new Date(Date.now() + DAY).toISOString(),
      },
    );
    return res.json().data.secret;
  };

  beforeAll(async () => {
    await testHelper.setupTestApp();
  });
  afterAll(async () => {
    await testHelper.teardownTestApp();
  });

  beforeEach(async () => {
    await testHelper.cleanDatabase();
    admin = await testHelper.createTestUser({
      email: "admin@ai-switch.test",
      password: "AdminPassword123!",
      firstName: "Ad",
      lastName: "Min",
      orgName: "AI Switch Org",
      role: MemberRole.ADMIN,
    });
    moderator = await testHelper.createTestUser({
      email: "moderator@ai-switch.test",
      password: "ModeratorPassword123!",
      firstName: "Mo",
      lastName: "Derator",
      organization: admin.organization,
      role: MemberRole.MODERATOR,
    });
    member = await testHelper.createTestUser({
      email: "member@ai-switch.test",
      password: "MemberPassword123!",
      firstName: "Mem",
      lastName: "Ber",
      organization: admin.organization,
      role: MemberRole.USER,
    });
    const created = await testHelper.makeAuthenticatedRequest(
      "POST",
      `/org/${admin.organization.id}/projects`,
      admin.accessToken,
      { name: "scanned", description: "" },
    );
    projectId = created.json().id;
    base = `/org/${admin.organization.id}/projects/${projectId}/ai_scans`;
    await finishedAnalysis();
    endpointId = (await addAiScanEndpoint(admin.organization.id)).id;
  });

  describe("the organization switch", () => {
    it("is off by default and refuses starts", async () => {
      const org = await testHelper.makeAuthenticatedRequest(
        "GET",
        `/org/${admin.organization.id}`,
        member.accessToken,
      );
      expect(org.json().data.ai_scans_enabled).toBe(false);

      const res = await start();
      expect(res.statusCode).toBe(403);
      expect(res.json().error_code).toBe("AiScansNotEnabled");
      expect(await scans().count()).toBe(0);
    });

    it("lets an ADMIN turn AI scans on, after which a MODERATOR starts a scan", async () => {
      expect((await switchTo(true)).statusCode).toBe(200);
      const org = await testHelper.makeAuthenticatedRequest(
        "GET",
        `/org/${admin.organization.id}`,
        member.accessToken,
      );
      expect(org.json().data.ai_scans_enabled).toBe(true);
      expect((await start()).statusCode).toBe(201);
    });

    it("refuses the switch to a MODERATOR", async () => {
      expect((await switchTo(true, moderator)).statusCode).toBe(403);
      expect((await start()).statusCode).toBe(403);
    });

    it("switching off cancels queued scans, keeps active ones and refuses new starts", async () => {
      await switchTo(true);
      const queued = await scanIn();
      const running = await scanIn({
        status: AiScanStatus.RUNNING,
        step_seq: 2,
      });
      const waiting = await scanIn({ status: AiScanStatus.WAITING_FOR_USER });

      expect((await switchTo(false)).statusCode).toBe(200);

      expect(await scans().findOneByOrFail({ id: queued })).toMatchObject({
        status: AiScanStatus.STOPPED,
        stop_reason: "AI scans were switched off.",
      });
      expect(
        (await scans().findOneByOrFail({ id: queued })).ended_on,
      ).not.toBeNull();
      expect((await scans().findOneByOrFail({ id: running })).status).toBe(
        "running",
      );
      expect((await scans().findOneByOrFail({ id: waiting })).status).toBe(
        "waiting_for_user",
      );

      const refused = await start();
      expect(refused.statusCode).toBe(403);
      expect(refused.json().error_code).toBe("AiScansNotEnabled");

      // Existing scans stay readable and can still be stopped.
      const list = await testHelper.makeAuthenticatedRequest(
        "GET",
        base,
        member.accessToken,
      );
      expect(list.statusCode).toBe(200);
      expect(list.json().data).toHaveLength(3);
      const stop = await testHelper.makeAuthenticatedRequest(
        "POST",
        `${base}/${running}/stop`,
        moderator.accessToken,
      );
      expect(stop.statusCode).toBe(201);
    });

    // Holds the start lock of the organization in a transaction until the callback ends.
    const withStartLock = async (
      during: (q: QueryRunner) => Promise<void>,
    ): Promise<void> => {
      const q = testHelper.getDataSource().createQueryRunner();
      await q.connect();
      await q.startTransaction();
      try {
        await q.query("SELECT pg_advisory_xact_lock($1, hashtext($2))", [
          AI_SCAN_START_LOCK,
          admin.organization.id,
        ]);
        await during(q);
        await q.commitTransaction();
      } finally {
        await q.release();
      }
    };

    // Waits until some request is blocked on an advisory lock.
    const someoneWaits = async (): Promise<void> => {
      for (let i = 0; i < 100; i++) {
        const [row] = await testHelper
          .getDataSource()
          .query(
            `SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND NOT granted`,
          );
        if (row.n > 0) return;
        await new Promise((r) => setTimeout(r, 50));
      }
      throw new Error("no request waited for the start lock");
    };

    it("cancels a scan whose start held the lock while the switch went off", async () => {
      await switchTo(true);
      let off!: ReturnType<typeof switchTo>;
      let id = "";
      await withStartLock(async (q) => {
        off = switchTo(false);
        await someoneWaits();
        id = (
          await q.query(
            `INSERT INTO ai_scan ("organizationId", "projectId", mode, status, created_on)
             VALUES ($1, $2, 'companion', 'queued', now()) RETURNING id`,
            [admin.organization.id, projectId],
          )
        )[0].id;
      });
      expect((await off).statusCode).toBe(200);
      expect((await scans().findOneByOrFail({ id })).status).toBe("stopped");
    });

    it("refuses a start that waited for the lock while the switch went off", async () => {
      await switchTo(true);
      let started!: ReturnType<typeof start>;
      await withStartLock(async () => {
        started = start();
        await someoneWaits();
        await testHelper
          .getDataSource()
          .query(
            `UPDATE organization SET ai_scans_enabled = false WHERE id = $1`,
            [admin.organization.id],
          );
      });
      const res = await started;
      expect(res.statusCode).toBe(403);
      expect(res.json().error_code).toBe("AiScansNotEnabled");
      expect(await scans().count()).toBe(0);
    });

    it("leaves an answered scan waiting for a free slot alone", async () => {
      await switchTo(true);
      const resuming = await scanIn({ started_on: new Date(), step_seq: 3 });
      expect((await switchTo(false)).statusCode).toBe(200);
      expect((await scans().findOneByOrFail({ id: resuming })).status).toBe(
        "queued",
      );
    });

    it("leaves another organization's queued scans alone", async () => {
      const other = await testHelper.createTestUser({
        email: "other@ai-switch.test",
        orgName: "Other Org",
        role: MemberRole.ADMIN,
      });
      await switchTo(true, other);
      const otherProject = (
        await testHelper.makeAuthenticatedRequest(
          "POST",
          `/org/${other.organization.id}/projects`,
          other.accessToken,
          { name: "theirs", description: "" },
        )
      ).json().id;
      await finishedAnalysis(other.organization.id, otherProject);
      const theirs = await start(
        other.accessToken,
        `/org/${other.organization.id}/projects/${otherProject}/ai_scans`,
        (await addAiScanEndpoint(other.organization.id)).id,
      );
      expect(theirs.statusCode).toBe(201);

      await switchTo(true);
      await switchTo(false);
      expect(
        (await scans().findOneByOrFail({ id: theirs.json().id })).status,
      ).toBe("queued");
    });
  });

  describe("roles", () => {
    const steering = (id: string) =>
      [
        ["POST", base, { mode: "companion", endpoint_id: endpointId }],
        ["POST", `${base}/${id}/stop`, undefined],
        [
          "POST",
          `${base}/${id}/checkpoints/00000000-0000-4000-8000-000000000000/answer`,
          { decision: {}, decision_ms: 1, why_count: 0 },
        ],
      ] as const;

    it("refuses start, stop, cancel and answer to a USER and an organization token", async () => {
      await switchTo(true);
      const queued = await scanIn();
      const running = await scanIn({ status: AiScanStatus.RUNNING });
      const secret = await issueToken();
      for (const token of [member.accessToken, secret]) {
        for (const id of [queued, running]) {
          for (const [method, path, body] of steering(id)) {
            const res = await testHelper.makeAuthenticatedRequest(
              method,
              path,
              token,
              body,
            );
            expect({ path, status: res.statusCode }).toEqual({
              path,
              status: 403,
            });
          }
        }
      }
      expect((await scans().findOneByOrFail({ id: queued })).status).toBe(
        "queued",
      );
      expect(
        (await scans().findOneByOrFail({ id: running })).stop_requested,
      ).toBe(false);
      expect(await scans().count()).toBe(2);
    });

    it("lets a MODERATOR cancel a queued scan and stop a running one", async () => {
      await switchTo(true);
      const queued = await scanIn();
      const running = await scanIn({ status: AiScanStatus.RUNNING });
      for (const id of [queued, running]) {
        const res = await testHelper.makeAuthenticatedRequest(
          "POST",
          `${base}/${id}/stop`,
          moderator.accessToken,
        );
        expect(res.statusCode).toBe(201);
      }
      expect((await scans().findOneByOrFail({ id: queued })).status).toBe(
        "stopped",
      );
      expect(
        (await scans().findOneByOrFail({ id: running })).stop_requested,
      ).toBe(true);
    });

    it("lets a USER read scans", async () => {
      await switchTo(true);
      const id = await scanIn();
      const one = await testHelper.makeAuthenticatedRequest(
        "GET",
        `${base}/${id}`,
        member.accessToken,
      );
      expect(one.statusCode).toBe(200);
    });
  });

  describe("visibility", () => {
    it("hides a scan from another organization sharing the project", async () => {
      const other = await testHelper.createTestUser({
        email: "sharer@ai-switch.test",
        orgName: "Sharing Org",
        role: MemberRole.ADMIN,
      });
      await testHelper
        .getDataSource()
        .query(
          `INSERT INTO organization_projects_project ("organizationId", "projectId") VALUES ($1, $2)`,
          [other.organization.id, projectId],
        );
      await switchTo(true);
      const id = await scanIn();

      const otherBase = `/org/${other.organization.id}/projects/${projectId}/ai_scans`;
      const list = await testHelper.makeAuthenticatedRequest(
        "GET",
        otherBase,
        other.accessToken,
      );
      expect(list.statusCode).toBe(200);
      expect(list.json().data).toEqual([]);
      for (const path of [
        `${otherBase}/${id}`,
        `${otherBase}/${id}/checkpoints`,
        `${otherBase}/${id}/hypotheses`,
        `${otherBase}/${id}/findings`,
      ]) {
        const res = await testHelper.makeAuthenticatedRequest(
          "GET",
          path,
          other.accessToken,
        );
        expect({ path, status: res.statusCode }).toEqual({ path, status: 404 });
      }
      const stop = await testHelper.makeAuthenticatedRequest(
        "POST",
        `${otherBase}/${id}/stop`,
        other.accessToken,
      );
      expect(stop.statusCode).toBe(404);
      const skip = await testHelper.makeAuthenticatedRequest(
        "PUT",
        `${otherBase}/${id}/hypotheses/H1/skip`,
        other.accessToken,
        { skipped: true },
      );
      expect(skip.statusCode).toBe(404);
      expect((await scans().findOneByOrFail({ id })).status).toBe("queued");
    });
  });

  describe("audit", () => {
    const entry = (fields: Record<string, unknown>) =>
      expect.objectContaining({ action_class: "AiScan", ...fields });

    it("records AI scans switched on and off at Medium with the actor", async () => {
      await switchTo(true);
      await switchTo(true);
      await switchTo(false);
      expect(await auditEntries(admin, "AiScansSwitchedOn")).toEqual([
        entry({
          action_severity: 1,
          blame_on_email: admin.user.email,
          description: "The User switched AI scans on.",
        }),
      ]);
      expect(await auditEntries(admin, "AiScansSwitchedOff")).toEqual([
        entry({
          action_severity: 1,
          blame_on_email: admin.user.email,
          description: "The User switched AI scans off.",
        }),
      ]);
    });

    it("records a start and a stop at Low with the actor", async () => {
      await switchTo(true);
      const id = (await start()).json().id as string;
      await scans().update(id, { status: AiScanStatus.RUNNING });
      await testHelper.makeAuthenticatedRequest(
        "POST",
        `${base}/${id}/stop`,
        moderator.accessToken,
      );
      expect(await auditEntries(admin, "AiScanStarted")).toEqual([
        entry({
          action_severity: 0,
          blame_on_email: moderator.user.email,
          description:
            "The User started a companion AI scan of project scanned.",
        }),
      ]);
      expect(await auditEntries(admin, "AiScanStopped")).toEqual([
        entry({
          action_severity: 0,
          blame_on_email: moderator.user.email,
          description: "The User stopped an AI scan of project scanned.",
        }),
      ]);
    });

    it("records a cancelled queued scan as stopped", async () => {
      await switchTo(true);
      const id = await scanIn();
      await testHelper.makeAuthenticatedRequest(
        "POST",
        `${base}/${id}/stop`,
        moderator.accessToken,
      );
      expect(await auditEntries(admin, "AiScanStopped")).toEqual([
        entry({
          action_severity: 0,
          blame_on_email: moderator.user.email,
          description:
            "The User cancelled a queued AI scan of project scanned.",
        }),
      ]);
    });

    it("records each queued scan switching off cancels, with the reason", async () => {
      await switchTo(true);
      await scanIn();
      await switchTo(false);
      expect(await auditEntries(admin, "AiScansSwitchedOff")).toEqual([
        entry({
          description:
            "The User switched AI scans off, which cancelled 1 queued scan.",
        }),
      ]);
      expect(await auditEntries(admin, "AiScanStopped")).toEqual([
        entry({
          action_severity: 0,
          blame_on_email: admin.user.email,
          description:
            "A queued AI scan of project scanned was cancelled: AI scans were switched off.",
        }),
      ]);
    });

    it("keeps source text, prompts and failure details out of entries", async () => {
      await switchTo(true);
      const id = await scanIn({
        status: AiScanStatus.STOPPED,
        failure_reason: "model said: SELECT * FROM users",
      });
      await testHelper.makeAuthenticatedRequest(
        "POST",
        `${base}/${id}/stop`,
        moderator.accessToken,
      );
      const log = JSON.stringify(await readAuditLog(admin));
      expect(log).not.toContain("SELECT");
      expect(log).not.toContain(id);
    });
  });
});
