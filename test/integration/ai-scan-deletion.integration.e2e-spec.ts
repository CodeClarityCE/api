import { MemberRole } from "../../src/base_modules/organizations/memberships/orgMembership.types";
import { createProject } from "../utils/deletion-fixtures";
import { testHelper, type TestUser } from "../utils/integration-test-helper";

// Every table holding a scan's rows, checked after a delete.
const SCAN_TABLES = [
  "ai_scan",
  "ai_scan_slice",
  "ai_scan_hypothesis",
  "ai_scan_finding",
  "ai_scan_checkpoint",
];

describe("Deleting AI scans with projects and organizations (integration)", () => {
  let owner: TestUser;
  let other: TestUser;

  const query = (sql: string, params: unknown[] = []): Promise<any[]> =>
    testHelper.getDataSource().query(sql, params);

  // Inserts a scan with a slice, hypothesis, finding and checkpoint.
  async function scan(
    orgId: string,
    projectId: string,
    status: string,
  ): Promise<string> {
    const [s] = await query(
      `INSERT INTO ai_scan (mode, status, created_on, "organizationId", "projectId")
       VALUES ('companion', $1, now(), $2, $3) RETURNING id`,
      [status, orgId, projectId],
    );
    const [slice] = await query(
      `INSERT INTO ai_scan_slice (key, kind, title, source, created_on, "scanId")
       VALUES ('S1', 'route', 'Login', 'model', now(), $1) RETURNING id`,
      [s.id],
    );
    const [hyp] = await query(
      `INSERT INTO ai_scan_hypothesis (key, focus, status, created_on, "scanId", "sliceId")
       VALUES ('H1', 'authentication', 'open', now(), $1, $2) RETURNING id`,
      [s.id, slice.id],
    );
    await query(
      `INSERT INTO ai_scan_finding (key, created_on, "scanId", "hypothesisId")
       VALUES ('F1', now(), $1, $2)`,
      [s.id, hyp.id],
    );
    await query(
      `INSERT INTO ai_scan_checkpoint (seq, kind, status, view, created_on, "scanId")
       VALUES (1, 'triage', 'pending', '{}', now(), $1)`,
      [s.id],
    );
    return s.id;
  }

  async function scanRowsLeft(): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const t of SCAN_TABLES) {
      out[t] = Number((await query(`SELECT count(*) n FROM ${t}`))[0].n);
    }
    return out;
  }

  const none = Object.fromEntries(SCAN_TABLES.map((t) => [t, 0]));

  beforeAll(async () => {
    await testHelper.setupTestApp();
  });
  afterAll(async () => {
    await testHelper.teardownTestApp();
  });

  beforeEach(async () => {
    await testHelper.cleanDatabase();
    owner = await testHelper.createTestUser({
      email: "owner@ai-scan-delete.test",
      orgName: "Scanning Org",
      role: MemberRole.OWNER,
    });
    other = await testHelper.createTestUser({
      email: "other@ai-scan-delete.test",
      orgName: "Other Org",
      role: MemberRole.OWNER,
    });
  });

  it("deleting a project removes its finished, running and waiting scans", async () => {
    const projectId = await createProject(owner, "scanned");
    for (const status of ["finished", "running", "waiting_for_user"]) {
      await scan(owner.organization.id, projectId, status);
    }
    expect((await scanRowsLeft())["ai_scan"]).toBe(3);

    const res = await testHelper.makeAuthenticatedRequest(
      "DELETE",
      `/org/${owner.organization.id}/projects/${projectId}`,
      owner.accessToken,
    );

    expect(res.statusCode).toBe(200);
    expect(await scanRowsLeft()).toEqual(none);
  });

  it("deleting an organization removes its scans on a shared project and keeps the other organization's", async () => {
    // A project of the other organization, shared with the one being deleted.
    const projectId = await createProject(other, "shared");
    await query(
      `INSERT INTO organization_projects_project ("organizationId", "projectId") VALUES ($1, $2)`,
      [owner.organization.id, projectId],
    );
    await scan(owner.organization.id, projectId, "finished");
    const ownProject = await createProject(owner, "own");
    await scan(owner.organization.id, ownProject, "running");
    const kept = await scan(other.organization.id, projectId, "finished");

    const res = await testHelper.makeAuthenticatedRequest(
      "DELETE",
      `/org/${owner.organization.id}`,
      owner.accessToken,
    );

    expect(res.statusCode).toBe(200);
    expect(
      await query(`SELECT id FROM project WHERE id = $1`, [projectId]),
    ).toHaveLength(1);
    expect(await query(`SELECT id FROM ai_scan`)).toEqual([{ id: kept }]);
    expect(await scanRowsLeft()).toEqual(
      Object.fromEntries(SCAN_TABLES.map((t) => [t, 1])),
    );
  });
});
