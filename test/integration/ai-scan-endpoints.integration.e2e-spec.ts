import {
  Analysis,
  AnalysisStatus,
} from "../../src/base_modules/analyses/analysis.entity";
import { MemberRole } from "../../src/base_modules/organizations/memberships/orgMembership.types";
import { Organization } from "../../src/base_modules/organizations/organization.entity";
import { AiScan } from "../../src/codeclarity_modules/ai_scans/ai-scan.entity";
import { AiScanEndpoint } from "../../src/codeclarity_modules/ai_scans/ai-scan-endpoint.entity";
import { AiScanEndpointStatus } from "../../src/codeclarity_modules/ai_scans/ai-scan-endpoint.types";
import {
  AiScanStepPublisher,
  type InMemoryAiScanStepPublisher,
} from "../../src/codeclarity_modules/ai_scans/ai-scan-step-publisher";
import {
  AiScanMode,
  AiScanStatus,
} from "../../src/codeclarity_modules/ai_scans/ai-scans.types";
import { Result } from "../../src/codeclarity_modules/results/result.entity";
import { addAiScanEndpoint } from "../utils/ai-scan-endpoint";
import { auditEntries } from "../utils/audit-log";
import { testHelper, type TestUser } from "../utils/integration-test-helper";
import { OllamaStub } from "../utils/ollama-stub";

const DAY = 24 * 60 * 60 * 1000;
const TAG = "qwen4-35b-a3b-scan:128k";

describe("AI scan endpoints (integration)", () => {
  let admin: TestUser;
  let moderator: TestUser;
  let member: TestUser;
  let base: string;
  const ollama = new OllamaStub();
  const allowed = process.env["AI_SCAN_ALLOWED_PRIVATE_HOSTS"];

  const endpoints = () =>
    testHelper.getDataSource().getRepository(AiScanEndpoint);

  const body = (overrides: Record<string, unknown> = {}) => ({
    name: "Lab Ollama",
    kind: "ollama",
    model: TAG,
    base_url: ollama.url,
    ...overrides,
  });

  const call = (
    method: "GET" | "POST" | "PATCH" | "DELETE",
    path: string,
    user: TestUser | string = admin,
    payload?: unknown,
  ) =>
    testHelper.makeAuthenticatedRequest(
      method,
      `${base}${path}`,
      typeof user === "string" ? user : user.accessToken,
      payload,
    );

  const create = async (overrides: Record<string, unknown> = {}) => {
    const res = await call("POST", "", admin, body(overrides));
    expect(res.statusCode).toBe(201);
    return res.json().id as string;
  };

  beforeAll(async () => {
    await ollama.start();
    process.env["AI_SCAN_ALLOWED_PRIVATE_HOSTS"] = "127.0.0.1";
    await testHelper.setupTestApp();
  });
  afterAll(async () => {
    await testHelper.teardownTestApp();
    await ollama.stop();
    if (allowed === undefined)
      delete process.env["AI_SCAN_ALLOWED_PRIVATE_HOSTS"];
    else process.env["AI_SCAN_ALLOWED_PRIVATE_HOSTS"] = allowed;
  });

  beforeEach(async () => {
    await testHelper.cleanDatabase();
    ollama.state = { version: "0.13.1", tags: [TAG], numCtx: 131072 };
    admin = await testHelper.createTestUser({
      email: "admin@ai-endpoints.test",
      password: "AdminPassword123!",
      firstName: "Ad",
      lastName: "Min",
      orgName: "AI Endpoint Org",
      role: MemberRole.ADMIN,
    });
    moderator = await testHelper.createTestUser({
      email: "moderator@ai-endpoints.test",
      password: "ModeratorPassword123!",
      firstName: "Mo",
      lastName: "Derator",
      organization: admin.organization,
      role: MemberRole.MODERATOR,
    });
    member = await testHelper.createTestUser({
      email: "member@ai-endpoints.test",
      password: "MemberPassword123!",
      firstName: "Mem",
      lastName: "Ber",
      organization: admin.organization,
      role: MemberRole.USER,
    });
    base = `/org/${admin.organization.id}/ai_scan_endpoints`;
  });

  describe("create, list, update and delete", () => {
    it("lets an ADMIN add an Ollama endpoint and lists every field to ADMINs", async () => {
      const id = await create({ max_concurrent_scans: 2 });
      const res = await call("GET", "");
      expect(res.statusCode).toBe(200);
      expect(res.json().data).toEqual([
        {
          id,
          name: "Lab Ollama",
          kind: "ollama",
          model: TAG,
          measured: true,
          status: "ok",
          status_error: null,
          checked_at: expect.any(String),
          base_url: ollama.url,
          context_length: 131072,
          max_concurrent_scans: 2,
          created_on: expect.any(String),
        },
      ]);
    });

    it("shows USERs name, kind, model and the measured label, and MODERATORs the status and where code goes too", async () => {
      const id = await create({ model: "llama-scan:128k" });
      const asMember = await call("GET", "", member);
      expect(asMember.statusCode).toBe(200);
      expect(asMember.json().data).toEqual([
        {
          id,
          name: "Lab Ollama",
          kind: "ollama",
          model: "llama-scan:128k",
          measured: false,
        },
      ]);
      const asModerator = await call("GET", "", moderator);
      expect(asModerator.json().data).toEqual([
        {
          id,
          name: "Lab Ollama",
          kind: "ollama",
          model: "llama-scan:128k",
          measured: false,
          status: "failing",
          status_error: "Ollama has no model llama-scan:128k.",
          checked_at: expect.any(String),
          base_url: ollama.url,
        },
      ]);
    });

    it("refuses changes from anyone below ADMIN", async () => {
      const id = await create();
      for (const user of [moderator, member]) {
        expect((await call("POST", "", user, body())).statusCode).toBe(403);
        expect(
          (await call("PATCH", `/${id}`, user, { name: "x" })).statusCode,
        ).toBe(403);
        expect((await call("DELETE", `/${id}`, user)).statusCode).toBe(403);
        expect((await call("POST", "/verify", user, body())).statusCode).toBe(
          403,
        );
        expect((await call("POST", `/${id}/test`, user)).statusCode).toBe(403);
      }
    });

    it("refuses organization tokens", async () => {
      const token = await testHelper.makeAuthenticatedRequest(
        "POST",
        `/org/${admin.organization.id}/tokens`,
        admin.accessToken,
        {
          name: "ci",
          scope: "analyze",
          expires_on: new Date(Date.now() + DAY).toISOString(),
        },
      );
      const secret = token.json().data.secret as string;
      expect((await call("GET", "", secret)).statusCode).toBe(403);
      expect((await call("POST", "", secret, body())).statusCode).toBe(403);
    });

    it("keeps endpoints inside their organization", async () => {
      const id = await create();
      const other = await testHelper.createTestUser({
        email: "other@ai-endpoints.test",
        password: "OtherPassword123!",
        orgName: "Other Org",
        role: MemberRole.ADMIN,
      });
      const otherBase = `/org/${other.organization.id}/ai_scan_endpoints`;
      const list = await testHelper.makeAuthenticatedRequest(
        "GET",
        otherBase,
        other.accessToken,
      );
      expect(list.json().data).toEqual([]);
      const patch = await testHelper.makeAuthenticatedRequest(
        "PATCH",
        `${otherBase}/${id}`,
        other.accessToken,
        { name: "taken" },
      );
      expect(patch.statusCode).toBe(404);
    });

    it("refuses a context length under 131,072 tokens", async () => {
      const res = await call(
        "POST",
        "",
        admin,
        body({ context_length: 65536 }),
      );
      expect(res.statusCode).toBe(400);
    });

    it("checks a new endpoint as it saves and stores a failing result", async () => {
      ollama.state.numCtx = 32768;
      const id = await create();
      expect(await endpoints().findOneByOrFail({ id })).toMatchObject({
        status: "failing",
        status_error: expect.stringContaining("32768"),
        checked_at: expect.any(Date),
      });
    });

    it("updates fields and checks again when the model or URL changes", async () => {
      const id = await create();
      await endpoints().update(id, {
        status: AiScanEndpointStatus.OK,
        checked_at: new Date(),
      });
      const res = await call("PATCH", `/${id}`, admin, {
        name: "Renamed",
        model: "other:128k",
      });
      expect(res.statusCode).toBe(200);
      const row = await endpoints().findOneByOrFail({ id });
      // The stub serves no other:128k, so the new check fails.
      expect(row).toMatchObject({
        name: "Renamed",
        model: "other:128k",
        status: "failing",
        status_error: expect.stringContaining("other:128k"),
        checked_at: expect.any(Date),
      });
    });

    it("deletes an endpoint so it is no longer listed", async () => {
      const id = await create();
      expect((await call("DELETE", `/${id}`)).statusCode).toBe(200);
      expect((await call("GET", "")).json().data).toEqual([]);
      expect((await endpoints().findOneByOrFail({ id })).removed).toBe(true);
      expect((await call("DELETE", `/${id}`)).statusCode).toBe(404);
    });

    it("audits create, update and delete at Medium with no base URL", async () => {
      const id = await create();
      await call("PATCH", `/${id}`, admin, { name: "Renamed" });
      await call("DELETE", `/${id}`);
      for (const action of [
        "AiScanEndpointCreated",
        "AiScanEndpointUpdated",
        "AiScanEndpointDeleted",
      ]) {
        const entries = await auditEntries(admin, action);
        expect(entries).toEqual([
          expect.objectContaining({
            action_class: "AiScan",
            action_severity: 1,
            blame_on_email: admin.user.email,
          }),
        ]);
        expect(entries[0]!.description).not.toContain(ollama.url);
      }
    });
  });

  describe("verify and test", () => {
    it("verifies unsaved values against the endpoint", async () => {
      const res = await call("POST", "/verify", admin, body());
      expect(res.statusCode).toBe(200);
      expect(res.json().data).toEqual({
        ok: true,
        error: null,
        version: "0.13.1",
        context_length: 131072,
      });
      expect(await endpoints().count()).toBe(0);
    });

    it("fails verify when the tag serves under 131,072 tokens", async () => {
      ollama.state.numCtx = 32768;
      const res = await call("POST", "/verify", admin, body());
      expect(res.json().data).toEqual({
        ok: false,
        error: expect.stringMatching(/32768.*131072/),
        version: "0.13.1",
        context_length: 32768,
      });
    });

    it("fails verify when the tag is missing", async () => {
      const res = await call("POST", "/verify", admin, body({ model: "nope" }));
      expect(res.json().data).toMatchObject({
        ok: false,
        error: expect.stringContaining("nope"),
      });
    });

    it("fails verify when the endpoint is unreachable", async () => {
      const res = await call(
        "POST",
        "/verify",
        admin,
        body({ base_url: "http://127.0.0.1:1" }),
      );
      expect(res.json().data).toMatchObject({
        ok: false,
        error: expect.stringContaining("unreachable"),
      });
    });

    it("stores the result of Test connection on the saved endpoint", async () => {
      const id = await create();
      const ok = await call("POST", `/${id}/test`);
      expect(ok.statusCode).toBe(200);
      expect(ok.json().data).toMatchObject({ ok: true, error: null });
      expect(await endpoints().findOneByOrFail({ id })).toMatchObject({
        status: "ok",
        status_error: null,
        checked_at: expect.any(Date),
      });

      ollama.state.numCtx = 8192;
      const failing = await call("POST", `/${id}/test`);
      expect(failing.json().data.ok).toBe(false);
      const listed = (await call("GET", "", moderator)).json().data[0];
      expect(listed).toMatchObject({
        status: "failing",
        status_error: expect.stringContaining("8192"),
      });
    });
  });

  describe("private hosts", () => {
    it.each([
      ["a hostname that resolves to loopback", "localhost"],
      ["a private address", "10.1.2.3"],
      ["the cloud metadata address", "169.254.169.254"],
    ])("refuses %s unless allowlisted", async (_label, host) => {
      const url = `http://${host}:${ollama.port}`;
      const saved = await call("POST", "", admin, body({ base_url: url }));
      expect(saved.statusCode).toBe(400);
      expect(saved.json().error_code).toBe("AiScanEndpointAddressNotAllowed");
      const verified = await call(
        "POST",
        "/verify",
        admin,
        body({ base_url: url }),
      );
      expect(verified.json().data).toMatchObject({
        ok: false,
        error: expect.stringContaining("AI_SCAN_ALLOWED_PRIVATE_HOSTS"),
      });
    });

    it("refuses moving a saved endpoint to a private address", async () => {
      const id = await create();
      const res = await call("PATCH", `/${id}`, admin, {
        base_url: `http://localhost:${ollama.port}`,
      });
      expect(res.statusCode).toBe(400);
    });

    it("accepts a hostname once the operator lists it", async () => {
      process.env["AI_SCAN_ALLOWED_PRIVATE_HOSTS"] = "127.0.0.1, localhost";
      try {
        const res = await call(
          "POST",
          "/verify",
          admin,
          body({ base_url: `http://localhost:${ollama.port}` }),
        );
        expect(res.json().data.ok).toBe(true);
      } finally {
        process.env["AI_SCAN_ALLOWED_PRIVATE_HOSTS"] = "127.0.0.1";
      }
    });
  });

  describe("scans on an endpoint", () => {
    let projectId: string;
    let scansBase: string;
    const scans = () => testHelper.getDataSource().getRepository(AiScan);

    const start = (endpointId: string, user = moderator) =>
      testHelper.makeAuthenticatedRequest("POST", scansBase, user.accessToken, {
        mode: "companion",
        endpoint_id: endpointId,
      });

    beforeEach(async () => {
      await testHelper
        .getDataSource()
        .getRepository(Organization)
        .update(admin.organization.id, { ai_scans_enabled: true });
      const created = await testHelper.makeAuthenticatedRequest(
        "POST",
        `/org/${admin.organization.id}/projects`,
        admin.accessToken,
        { name: "scanned", description: "" },
      );
      projectId = created.json().id;
      scansBase = `/org/${admin.organization.id}/projects/${projectId}/ai_scans`;
      const analysis = await testHelper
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
          project: { id: projectId },
          organization: { id: admin.organization.id },
        } as unknown as Analysis);
      await testHelper
        .getDataSource()
        .getRepository(Result)
        .save({
          analysis,
          plugin: "js-sbom",
          result: {} as never,
          created_on: new Date(),
        });
    });

    it("needs an endpoint to start", async () => {
      const res = await testHelper.makeAuthenticatedRequest(
        "POST",
        scansBase,
        moderator.accessToken,
        { mode: "companion" },
      );
      expect(res.statusCode).toBe(400);
    });

    it("freezes the endpoint's settings when a scan starts, so later edits do not reach it", async () => {
      const id = await create({ max_concurrent_scans: 3 });
      const res = await start(id);
      expect(res.statusCode).toBe(201);
      await call("PATCH", `/${id}`, admin, { model: "changed:128k" });
      const scan = await scans().findOneOrFail({
        where: { id: res.json().id },
        relations: { endpoint_row: true },
      });
      expect(scan.endpoint_row?.id).toBe(id);
      expect(scan.endpoint).toEqual({
        id,
        name: "Lab Ollama",
        kind: "ollama",
        model: TAG,
        baseUrl: ollama.url,
        contextLength: 131072,
        maxConcurrentScans: 3,
      });
    });

    it("refuses a removed, failing or foreign endpoint", async () => {
      const removed = await addAiScanEndpoint(admin.organization.id, {
        removed: true,
      });
      const failing = await addAiScanEndpoint(admin.organization.id, {
        status: "failing" as AiScanEndpoint["status"],
        status_error: "Ollama is unreachable (/api/version).",
      });
      const other = await testHelper.createTestUser({
        email: "foreign@ai-endpoints.test",
        password: "ForeignPassword123!",
        orgName: "Foreign Org",
        role: MemberRole.ADMIN,
      });
      const foreign = await addAiScanEndpoint(other.organization.id);
      for (const e of [removed, failing, foreign]) {
        const res = await start(e.id);
        expect(res.statusCode).toBe(409);
        expect(res.json().error_code).toBe("AiScanEndpointUnavailable");
      }
    });

    it("stops the active scans of a deleted endpoint with the reason", async () => {
      const id = await create();
      const other = await create({ name: "Other" });
      // Saved directly: a project may hold only one active scan through the API.
      const scanOn = async (
        endpoint: string,
        fields: Partial<AiScan> = {},
      ): Promise<string> =>
        (
          await scans().save({
            organization: { id: admin.organization.id },
            project: { id: projectId },
            mode: AiScanMode.COMPANION,
            endpoint_row: { id: endpoint },
            status: AiScanStatus.QUEUED,
            created_on: new Date(),
            ...fields,
          })
        ).id;
      const queued = await scanOn(id);
      const running = await scanOn(id, { status: AiScanStatus.RUNNING });
      const waiting = await scanOn(id, {
        status: AiScanStatus.WAITING_FOR_USER,
        step_seq: 4,
      });
      const ended = await scanOn(id, { status: AiScanStatus.FINISHED });
      const untouched = await scanOn(other);
      const publisher = testHelper
        .getApp()
        .get<InMemoryAiScanStepPublisher>(AiScanStepPublisher);
      publisher.published.length = 0;

      expect((await call("DELETE", `/${id}`)).statusCode).toBe(200);

      const reason = "Endpoint no longer available.";
      expect(await scans().findOneByOrFail({ id: queued })).toMatchObject({
        status: "stopped",
        stop_reason: reason,
      });
      expect(await scans().findOneByOrFail({ id: running })).toMatchObject({
        status: "running",
        stop_requested: true,
        stop_reason: reason,
      });
      expect(await scans().findOneByOrFail({ id: waiting })).toMatchObject({
        status: "running",
        step_seq: 5,
        next_step: { kind: "stop" },
        stop_reason: reason,
      });
      expect(publisher.published).toEqual([{ scanId: waiting, seq: 5 }]);
      expect(await scans().findOneByOrFail({ id: ended })).toMatchObject({
        status: "finished",
        stop_reason: null,
      });
      expect(await scans().findOneByOrFail({ id: untouched })).toMatchObject({
        status: "queued",
      });
      expect(await auditEntries(admin, "AiScanStopped")).toEqual([
        expect.objectContaining({
          description: expect.stringContaining(reason),
        }),
      ]);
    });
  });
});
