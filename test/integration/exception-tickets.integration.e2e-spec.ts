import { DataSource } from "typeorm";

import { MemberRole } from "../../src/base_modules/organizations/memberships/orgMembership.types";
import { testHelper, type TestUser } from "../utils/integration-test-helper";
import {
  createRunDatabase,
  dropRunDatabase,
  runDatabaseName,
} from "../utils/run-database";
import {
  type FindingFixture,
  VulnerabilityInstanceFixtures,
} from "../utils/vulnerability-instance-fixtures";

const QS_CVE = "CVE-2099-7301";
const QS_OTHER_CVE = "CVE-2099-7302";
const LODASH_CVE = "CVE-2099-7303";

const QS_FORCE = { kind: "force_version", workspace: ".", package: "qs" };

interface TicketEventRow {
  event_type: string;
  event_data: Record<string, unknown>;
}

describe("Remediation tickets follow exceptions (e2e)", () => {
  let user: TestUser;
  let seed: VulnerabilityInstanceFixtures;
  let knowledge: DataSource;
  const knowledgeDb = runDatabaseName("knowledge");

  beforeAll(async () => {
    await createRunDatabase(knowledgeDb);
    knowledge = new DataSource({
      type: "postgres",
      host: process.env["PG_DB_HOST"] ?? "localhost",
      port: Number(process.env["PG_DB_PORT"] ?? 5432),
      username: process.env["PG_DB_USER"] ?? "postgres",
      password: process.env["PG_DB_PASSWORD"] ?? "",
      database: knowledgeDb,
      entities: ["src/codeclarity_modules/knowledge/**/*.entity.ts"],
      synchronize: true,
      extra: { max: 2 },
    });
    await knowledge.initialize();
    process.env["KNOWLEDGE_TEST_DB_NAME"] = knowledgeDb;
    await testHelper.setupTestApp();
  });

  afterAll(async () => {
    await testHelper.teardownTestApp();
    delete process.env["KNOWLEDGE_TEST_DB_NAME"];
    if (knowledge?.isInitialized) await knowledge.destroy();
    await dropRunDatabase(knowledgeDb);
  });

  beforeEach(async () => {
    await testHelper.cleanDatabase();
    user = await testHelper.createTestUser({
      email: "admin@exception-tickets.com",
      role: MemberRole.ADMIN,
    });
    seed = new VulnerabilityInstanceFixtures(user);
  });

  const finding = (
    id: string,
    pkg: string,
    version: string,
    fixed: string,
  ): FindingFixture => ({
    id,
    dependency: pkg,
    version,
    score: 7.5,
    ranges: [{ source: "OSV", fixed }],
  });

  const FINDINGS = [
    finding(QS_CVE, "qs", "6.5.0", "6.5.3"),
    finding(QS_OTHER_CVE, "qs", "6.5.0", "6.5.2"),
    finding(LODASH_CVE, "lodash", "4.17.15", "4.17.21"),
  ];

  // One analysis of the project installing qs through express and lodash directly.
  const analyse = async (
    projectId: string,
    findings: FindingFixture[] = FINDINGS,
    age = "2 hours",
  ): Promise<string> => {
    const id = await seed.analysis({
      projectId,
      age,
      workspaces: {
        ".": {
          topLevel: ["express@4.17.0", "lodash@4.17.15"],
          packages: { "express@4.17.0": ["qs@6.5.0"] },
          findings,
        },
      },
    });
    await seed.store();
    return id;
  };

  const request = (
    method: Parameters<typeof testHelper.makeAuthenticatedRequest>[0],
    path: string,
    body?: object,
  ) =>
    testHelper.makeAuthenticatedRequest(
      method,
      `/org/${user.organization.id}${path}`,
      user.accessToken,
      body,
    );

  const setAutoResolve = async (enabled: boolean): Promise<void> => {
    const response = await request("PATCH", "/settings", {
      auto_resolve_tickets: enabled,
    });
    expect(response.statusCode).toBeLessThan(300);
  };

  const createTicket = async (
    projectId: string,
    remediation: object = QS_FORCE,
  ): Promise<string> => {
    const response = await request(
      "POST",
      `/projects/${projectId}/tickets/from-remediation`,
      remediation,
    );
    expect(response.statusCode).toBe(201);
    return response.json().data.ticket_id as string;
  };

  const ticket = async (id: string) => {
    const response = await request("GET", `/tickets/${id}`);
    expect(response.statusCode).toBe(200);
    return response.json().data;
  };

  const events = async (id: string): Promise<TicketEventRow[]> => {
    const response = await request("GET", `/tickets/${id}/events`);
    expect(response.statusCode).toBe(200);
    return response.json().data as TicketEventRow[];
  };

  const except = async (
    vulnerabilityId: string,
    projectId: string | null,
    extra: object = {},
  ): Promise<string> => {
    const response = await request("POST", "/exceptions", {
      project_id: projectId,
      vulnerability_id: vulnerabilityId,
      package: "qs",
      ecosystem: null,
      version: null,
      kind: "false_positive",
      statement: "Not reachable in our build.",
      ...extra,
    });
    expect(response.statusCode).toBe(201);
    return response.json().id as string;
  };

  const revoke = async (id: string): Promise<void> => {
    const response = await request("POST", `/exceptions/${id}/revoke`);
    expect(response.statusCode).toBeLessThan(300);
  };

  it("resolves a ticket with EXCEPTED once every instance is excepted and auto-resolve is on", async () => {
    await setAutoResolve(true);
    const projectId = await seed.project("api");
    const analysisId = await analyse(projectId);
    const ticketId = await createTicket(projectId);

    const first = await except(QS_CVE, projectId);
    expect((await ticket(ticketId)).status).toBe("OPEN");
    const second = await except(QS_OTHER_CVE, projectId);

    const resolved = await ticket(ticketId);
    expect(resolved.status).toBe("RESOLVED");
    expect(resolved.resolved_on).toEqual(expect.any(String));
    const history = await events(ticketId);
    expect(history).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          event_type: "OCCURRENCE_RESOLVED",
          event_data: {
            vulnerability_id: QS_CVE,
            analysis_id: analysisId,
            source: "automation",
            exception_id: first,
          },
        }),
        expect.objectContaining({
          event_type: "OCCURRENCE_RESOLVED",
          event_data: {
            vulnerability_id: QS_OTHER_CVE,
            analysis_id: analysisId,
            source: "automation",
            exception_id: second,
          },
        }),
        expect.objectContaining({
          event_type: "EXCEPTED",
          event_data: {
            source: "automation",
            analysis_id: analysisId,
            exception_ids: [first, second].sort(),
          },
        }),
        expect.objectContaining({
          event_type: "STATUS_CHANGED",
          event_data: expect.objectContaining({ new_status: "RESOLVED" }),
        }),
      ]),
    );
  });

  it("keeps the ticket open with no active instances when auto-resolve is off", async () => {
    await setAutoResolve(false);
    const projectId = await seed.project("api");
    await analyse(projectId);
    const ticketId = await createTicket(projectId);

    await except(QS_CVE, null);
    await except(QS_OTHER_CVE, null);

    const details = await ticket(ticketId);
    expect(details.status).toBe("OPEN");
    expect(details.active_occurrence_count).toBe(0);
    expect((await events(ticketId)).map((e) => e.event_type)).not.toContain(
      "EXCEPTED",
    );
  });

  it("reopens a ticket resolved by exception when the exception is revoked", async () => {
    await setAutoResolve(true);
    const projectId = await seed.project("api");
    const analysisId = await analyse(projectId);
    const ticketId = await createTicket(projectId);
    const first = await except(QS_CVE, projectId);
    await except(QS_OTHER_CVE, projectId);
    expect((await ticket(ticketId)).status).toBe("RESOLVED");

    await revoke(first);

    const reopened = await ticket(ticketId);
    expect(reopened.status).toBe("OPEN");
    expect(reopened.resolved_on).toBeNull();
    expect(reopened.active_occurrence_count).toBe(1);
    expect(await events(ticketId)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          event_type: "REOPENED",
          event_data: { source: "automation", analysis_id: analysisId },
        }),
        expect.objectContaining({
          event_type: "STATUS_CHANGED",
          event_data: {
            old_status: "RESOLVED",
            new_status: "OPEN",
            source: "automation",
            analysis_id: analysisId,
          },
        }),
        expect.objectContaining({
          event_type: "OCCURRENCE_ADDED",
          event_data: expect.objectContaining({ vulnerability_id: QS_CVE }),
        }),
      ]),
    );
  });

  it("syncs the tickets after an exception is edited", async () => {
    await setAutoResolve(true);
    const projectId = await seed.project("api");
    await analyse(projectId);
    const ticketId = await createTicket(projectId);
    await except(QS_CVE, projectId);
    const second = await except(QS_OTHER_CVE, projectId, { package: "lodash" });
    // Moved to qs behind the API, so only the edit's sync can see it.
    await testHelper
      .getDataSource()
      .query(
        `UPDATE vulnerability_exception SET package = 'qs' WHERE id = $1`,
        [second],
      );
    expect((await ticket(ticketId)).status).toBe("OPEN");

    const response = await request("PATCH", `/exceptions/${second}`, {
      statement: "Edited",
    });

    expect(response.statusCode).toBeLessThan(300);
    expect((await ticket(ticketId)).status).toBe("RESOLVED");
  });

  it("does not reopen a ticket resolved by hand", async () => {
    await setAutoResolve(false);
    const projectId = await seed.project("api");
    await analyse(projectId);
    const ticketId = await createTicket(projectId);
    const first = await except(QS_CVE, projectId);
    const response = await request("PATCH", `/tickets/${ticketId}`, {
      status: "RESOLVED",
    });
    expect(response.statusCode).toBeLessThan(300);

    await revoke(first);

    expect((await ticket(ticketId)).status).toBe("RESOLVED");
  });

  it("resolves without EXCEPTED, and never reopens, when the last instance left by a fix", async () => {
    await setAutoResolve(true);
    const projectId = await seed.project("api");
    await analyse(projectId, FINDINGS, "3 hours");
    const ticketId = await createTicket(projectId);
    const first = await except(QS_CVE, projectId);
    expect((await ticket(ticketId)).status).toBe("OPEN");

    // The other qs vulnerability is fixed; the excepted one stays.
    await analyse(
      projectId,
      FINDINGS.filter((f) => f.id !== QS_OTHER_CVE),
      "2 hours",
    );
    expect((await ticket(ticketId)).status).toBe("RESOLVED");
    expect((await events(ticketId)).map((e) => e.event_type)).not.toContain(
      "EXCEPTED",
    );

    await revoke(first);

    expect((await ticket(ticketId)).status).toBe("RESOLVED");
  });

  it("does not reopen a ticket resolved because its instances were fixed", async () => {
    await setAutoResolve(true);
    const projectId = await seed.project("api");
    await analyse(projectId, FINDINGS, "3 hours");
    const ticketId = await createTicket(projectId);
    await analyse(
      projectId,
      [finding(LODASH_CVE, "lodash", "4.17.15", "4.17.21")],
      "2 hours",
    );
    expect((await ticket(ticketId)).status).toBe("RESOLVED");

    // The fix is undone, and an exception elsewhere runs the sync.
    await analyse(projectId, FINDINGS, "1 hour");
    await except(LODASH_CVE, projectId, { package: "lodash" });

    expect((await ticket(ticketId)).status).toBe("RESOLVED");
  });
});
