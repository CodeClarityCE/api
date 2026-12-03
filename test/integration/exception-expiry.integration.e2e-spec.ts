import { DataSource } from "typeorm";

import { MemberRole } from "../../src/base_modules/organizations/memberships/orgMembership.types";
import {
  ExceptionExpirySweep,
  EXPIRY_SWEEP_LOCK,
} from "../../src/codeclarity_modules/exceptions/exception-expiry-sweep";
import { auditEntries } from "../utils/audit-log";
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

const QS_CVE = "CVE-2099-7401";
const QS_OTHER_CVE = "CVE-2099-7402";

const QS_FORCE = { kind: "force_version", workspace: ".", package: "qs" };

const finding = (id: string, fixed: string): FindingFixture => ({
  id,
  dependency: "qs",
  version: "6.5.0",
  score: 7.5,
  ranges: [{ source: "OSV", fixed }],
});

describe("Expired exceptions end on their own (e2e)", () => {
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
      email: "admin@exception-expiry.com",
      role: MemberRole.ADMIN,
    });
    seed = new VulnerabilityInstanceFixtures(user);
  });

  const sweep = (): Promise<number> =>
    testHelper.getApp().get(ExceptionExpirySweep).sweep();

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

  // One analysis of a project installing qs, with two vulnerabilities, through express.
  const analysedProject = async (): Promise<string> => {
    const projectId = await seed.project("api");
    await seed.analysis({
      projectId,
      age: "2 hours",
      workspaces: {
        ".": {
          topLevel: ["express@4.17.0"],
          packages: { "express@4.17.0": ["qs@6.5.0"] },
          findings: [finding(QS_CVE, "6.5.3"), finding(QS_OTHER_CVE, "6.5.2")],
        },
      },
    });
    await seed.store();
    return projectId;
  };

  const except = async (
    vulnerabilityId: string,
    projectId: string | null,
  ): Promise<string> => {
    const response = await request("POST", "/exceptions", {
      project_id: projectId,
      vulnerability_id: vulnerabilityId,
      package: "qs",
      kind: "accepted_risk",
      statement: "Fix planned next sprint.",
      expires_on: new Date(Date.now() + 86_400_000).toISOString(),
    });
    expect(response.statusCode).toBe(201);
    return response.json().id as string;
  };

  // Moves an exception's expiry into the past, as time passing would.
  const expire = (id: string): Promise<unknown> =>
    testHelper
      .getDataSource()
      .query(
        `UPDATE vulnerability_exception SET expires_on = now() - interval '1 hour' WHERE id = $1`,
        [id],
      );

  const ended = async (): Promise<
    { id: string; ended_on: string; end_reason: string; expires_on: string }[]
  > => {
    const response = await request("GET", "/exceptions?state=ended");
    expect(response.statusCode).toBe(200);
    return response.json().data;
  };

  const ticketStatus = async (id: string): Promise<string> => {
    const response = await request("GET", `/tickets/${id}`);
    expect(response.statusCode).toBe(200);
    return response.json().data.status as string;
  };

  it("ends exceptions past their expiry with reason expired and audits each with a system actor", async () => {
    const projectId = await analysedProject();
    const past = await except(QS_CVE, projectId);
    const orgWide = await except(QS_OTHER_CVE, null);
    const future = await except(QS_OTHER_CVE, projectId);
    await expire(past);
    await expire(orgWide);
    const before = await ended();

    expect(await sweep()).toBe(2);

    const after = await ended();
    expect(after.map((row) => row.id).sort()).toEqual([past, orgWide].sort());
    for (const row of after) {
      expect(row.end_reason).toBe("expired");
      // The ended tab shows the same end time as before the sweep.
      expect(row.ended_on).toBe(before.find((b) => b.id === row.id)?.ended_on);
    }
    const activeIds = (await request("GET", "/exceptions?state=active"))
      .json()
      .data.map((row: { id: string }) => row.id);
    expect(activeIds).toEqual([future]);

    const audits = await auditEntries(user, "ExceptionExpired");
    expect(audits).toHaveLength(2);
    for (const entry of audits) {
      expect(entry.blame_on_email).toBeNull();
      expect(entry.blame_on_token_id ?? null).toBeNull();
      expect(entry.blame_on_token_name ?? null).toBeNull();
    }
    const day = (id: string): string | undefined =>
      after.find((row) => row.id === id)?.expires_on.slice(0, 10);
    expect(audits.map((e) => e.description).sort()).toEqual(
      [
        `CodeClarity ended the exception recording ${QS_CVE} in qs as an accepted risk in project api: it expired on ${day(past)}.`,
        `CodeClarity ended the exception recording ${QS_OTHER_CVE} in qs as an accepted risk in every project: it expired on ${day(orgWide)}.`,
      ].sort(),
    );

    // A second sweep finds nothing left to end.
    expect(await sweep()).toBe(0);
    expect(await auditEntries(user, "ExceptionExpired")).toHaveLength(2);
  });

  it("does nothing while another sweep holds the lock", async () => {
    const projectId = await analysedProject();
    const past = await except(QS_CVE, projectId);
    await expire(past);
    const holder = testHelper.getDataSource().createQueryRunner();
    await holder.connect();
    await holder.startTransaction();
    try {
      await holder.query(`SELECT pg_advisory_xact_lock(${EXPIRY_SWEEP_LOCK})`);

      expect(await sweep()).toBe(0);
      expect(await auditEntries(user, "ExceptionExpired")).toHaveLength(0);
    } finally {
      await holder.rollbackTransaction();
      await holder.release();
    }

    expect(await sweep()).toBe(1);
  });

  it("reopens tickets the expired exception had resolved", async () => {
    const settings = await request("PATCH", "/settings", {
      auto_resolve_tickets: true,
    });
    expect(settings.statusCode).toBeLessThan(300);
    const projectId = await analysedProject();
    const created = await request(
      "POST",
      `/projects/${projectId}/tickets/from-remediation`,
      QS_FORCE,
    );
    expect(created.statusCode).toBe(201);
    const ticketId = created.json().data.ticket_id as string;
    const first = await except(QS_CVE, projectId);
    await except(QS_OTHER_CVE, null);
    expect(await ticketStatus(ticketId)).toBe("RESOLVED");

    await expire(first);
    await sweep();

    expect(await ticketStatus(ticketId)).toBe("OPEN");
    const events = (await request("GET", `/tickets/${ticketId}/events`)).json()
      .data as { event_type: string }[];
    expect(events.map((e) => e.event_type)).toContain("REOPENED");
  });
});
