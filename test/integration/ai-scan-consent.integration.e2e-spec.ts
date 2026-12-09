import {
  Analysis,
  AnalysisStatus,
} from "../../src/base_modules/analyses/analysis.entity";
import { MemberRole } from "../../src/base_modules/organizations/memberships/orgMembership.types";
import { Organization } from "../../src/base_modules/organizations/organization.entity";
import { AiScan } from "../../src/codeclarity_modules/ai_scans/ai-scan.entity";
import { AiScanEndpoint } from "../../src/codeclarity_modules/ai_scans/ai-scan-endpoint.entity";
import { AiScanEndpointStatus } from "../../src/codeclarity_modules/ai_scans/ai-scan-endpoint.types";
import { AiScanEndpointConsent } from "../../src/codeclarity_modules/ai_scans/ai-scan-endpoint-consent.entity";
import { AiScanStatus } from "../../src/codeclarity_modules/ai_scans/ai-scans.types";
import { Result } from "../../src/codeclarity_modules/results/result.entity";
import { AnthropicStub } from "../utils/anthropic-stub";
import { auditEntries, readAuditLog } from "../utils/audit-log";
import { testHelper, type TestUser } from "../utils/integration-test-helper";

// Made-up key shaped like a real one, built at run time so the secret scan skips it.
const KEY = ["sk", "ant", "api03", "consent-test-value"].join("-");
const VERSION = 1;
const CONSENT = { authorized: true, text_version: VERSION };

describe("Consent for hosted AI scan endpoints (integration)", () => {
  let admin: TestUser;
  let moderator: TestUser;
  let member: TestUser;
  let base: string;
  const anthropic = new AnthropicStub();
  const allowed = process.env["AI_SCAN_ALLOWED_PRIVATE_HOSTS"];

  const db = () => testHelper.getDataSource();
  const consents = () => db().getRepository(AiScanEndpointConsent);

  const hosted = (overrides: Record<string, unknown> = {}) => ({
    name: "Hosted Claude",
    kind: "anthropic",
    api_key: KEY,
    base_url: anthropic.url,
    max_cost_per_scan_usd: 25,
    consent: CONSENT,
    ...overrides,
  });

  const call = (
    method: "GET" | "POST" | "PATCH" | "DELETE",
    path: string,
    user: TestUser = admin,
    payload?: unknown,
  ) =>
    testHelper.makeAuthenticatedRequest(
      method,
      `${base}${path}`,
      user.accessToken,
      payload,
    );

  const create = async (overrides: Record<string, unknown> = {}) => {
    const res = await call("POST", "", admin, hosted(overrides));
    expect(res.statusCode).toBe(201);
    return res.json().id as string;
  };

  const listed = async (id: string, user: TestUser = admin) =>
    (await call("GET", "", user))
      .json()
      .data.find((e: { id: string }) => e.id === id);

  beforeAll(async () => {
    await anthropic.start();
    anthropic.key = KEY;
    process.env["AI_SCAN_ALLOWED_PRIVATE_HOSTS"] = "127.0.0.1";
    await testHelper.setupTestApp();
  });
  afterAll(async () => {
    await testHelper.teardownTestApp();
    await anthropic.stop();
    if (allowed === undefined)
      delete process.env["AI_SCAN_ALLOWED_PRIVATE_HOSTS"];
    else process.env["AI_SCAN_ALLOWED_PRIVATE_HOSTS"] = allowed;
  });

  beforeEach(async () => {
    await testHelper.cleanDatabase();
    admin = await testHelper.createTestUser({
      email: "admin@ai-consent.test",
      password: "AdminPassword123!",
      firstName: "Ada",
      lastName: "Admin",
      orgName: "AI Consent Org",
      role: MemberRole.ADMIN,
    });
    moderator = await testHelper.createTestUser({
      email: "moderator@ai-consent.test",
      password: "ModeratorPassword123!",
      firstName: "Mo",
      lastName: "Derator",
      organization: admin.organization,
      role: MemberRole.MODERATOR,
    });
    member = await testHelper.createTestUser({
      email: "member@ai-consent.test",
      password: "MemberPassword123!",
      firstName: "Mem",
      lastName: "Ber",
      organization: admin.organization,
      role: MemberRole.USER,
    });
    base = `/org/${admin.organization.id}/ai_scan_endpoints`;
  });

  describe("saving a hosted endpoint", () => {
    it("refuses to save a hosted endpoint without consent", async () => {
      const missing = await call(
        "POST",
        "",
        admin,
        hosted({ consent: undefined }),
      );
      expect(missing.statusCode).toBe(400);
      expect(missing.json().error_code).toBe("AiScanEndpointConsentMissing");
      const unticked = await call(
        "POST",
        "",
        admin,
        hosted({ consent: { authorized: false, text_version: VERSION } }),
      );
      expect(unticked.statusCode).toBe(400);
      expect(await db().getRepository(AiScanEndpoint).count()).toBe(0);
    });

    it("refuses consent to an older text version", async () => {
      const res = await call(
        "POST",
        "",
        admin,
        hosted({ consent: { authorized: true, text_version: VERSION - 1 } }),
      );
      expect(res.statusCode).toBe(400);
      expect(res.json().error_code).toBe("AiScanConsentOutdated");
    });

    it("records who consented to which provider, model, base URL and text, and audits it at High", async () => {
      const id = await create();
      const rows = await consents().find({
        where: { endpoint: { id } },
        relations: { given_by: true },
      });
      expect(rows).toEqual([
        expect.objectContaining({
          provider: "anthropic",
          model: "claude-opus-5-5",
          base_url: anthropic.url,
          text_version: VERSION,
          text_hash: expect.stringMatching(/^[0-9a-f]{64}$/),
          withdrawn_on: null,
        }),
      ]);
      expect(rows[0]!.given_by!.id).toBe(admin.user.id);
      expect(await auditEntries(admin, "AiScanConsentGiven")).toEqual([
        expect.objectContaining({
          action_class: "AiScan",
          action_severity: 2,
          blame_on_email: admin.user.email,
          description: expect.stringContaining("claude-opus-5-5"),
        }),
      ]);
    });

    it("needs no consent for an Ollama endpoint", async () => {
      const res = await call("POST", "", admin, {
        name: "Lab",
        kind: "ollama",
        model: "qwen4-35b-a3b-scan:128k",
        base_url: "http://127.0.0.1:11434",
      });
      expect(res.statusCode).toBe(201);
      expect(await consents().count()).toBe(0);
    });
  });
  describe("changing a hosted endpoint", () => {
    it("asks for consent again when the model or base URL changes, not for a cap or price edit", async () => {
      const id = await create();
      const cap = await call("PATCH", `/${id}`, admin, {
        max_cost_per_scan_usd: 40,
        max_concurrent_scans: 2,
        price_table: { input: 3, output: 15, cache_write: 6, cache_read: 0.3 },
      });
      expect(cap.statusCode).toBe(200);

      const repoint = await call("PATCH", `/${id}`, admin, {
        model: "claude-sonnet-5-5",
      });
      expect(repoint.statusCode).toBe(400);
      expect(repoint.json().error_code).toBe("AiScanEndpointConsentMissing");
      expect(
        (await db().getRepository(AiScanEndpoint).findOneByOrFail({ id }))
          .model,
      ).toBe("claude-opus-5-5");

      // A new base URL needs the key again.
      const moved = await call("PATCH", `/${id}`, admin, {
        base_url: `${anthropic.url}/proxy`,
        api_key: KEY,
        consent: CONSENT,
      });
      expect(moved.statusCode).toBe(200);
      const latest = await consents().find({
        where: { endpoint: { id } },
        order: { given_on: "DESC" },
      });
      expect(latest).toHaveLength(2);
      expect(latest[0]!.base_url).toBe(`${anthropic.url}/proxy`);
      expect(await auditEntries(admin, "AiScanConsentGiven")).toHaveLength(2);
    });

    it("asks for consent when an Ollama endpoint becomes hosted", async () => {
      const res = await call("POST", "", admin, {
        name: "Lab",
        kind: "ollama",
        model: "qwen4-35b-a3b-scan:128k",
        base_url: "http://127.0.0.1:11434",
      });
      const id = res.json().id as string;
      const turn = {
        kind: "anthropic",
        model: "claude-opus-5-5",
        base_url: anthropic.url,
        api_key: KEY,
        max_cost_per_scan_usd: 10,
      };
      expect((await call("PATCH", `/${id}`, admin, turn)).statusCode).toBe(400);
      expect(
        (await call("PATCH", `/${id}`, admin, { ...turn, consent: CONSENT }))
          .statusCode,
      ).toBe(200);
      expect((await listed(id)).consent_state).toBe("given");
    });
  });

  describe("showing consent", () => {
    it("shows MODERATORs who consented and when, and USERs nothing of it", async () => {
      const id = await create();
      expect(await listed(id, moderator)).toMatchObject({
        consent_state: "given",
        consent: {
          id: expect.any(String),
          given_by: "Ada Admin",
          given_on: expect.any(String),
          provider: "anthropic",
          model: "claude-opus-5-5",
          base_url: anthropic.url,
          text_version: VERSION,
          text_hash: expect.stringMatching(/^[0-9a-f]{64}$/),
          withdrawn_on: null,
          withdrawn_by: null,
        },
      });
      const seen = await listed(id, member);
      expect(seen.consent).toBeUndefined();
      expect(seen.consent_state).toBeUndefined();
    });

    it("serves the consent text for the values on the form, to ADMINs only", async () => {
      const q = `?model=claude-opus-5-5&base_url=${encodeURIComponent(anthropic.url)}`;
      const res = await call("GET", `/consent_text${q}`);
      expect(res.statusCode).toBe(200);
      const text = res.json().data;
      expect(text).toMatchObject({
        version: VERSION,
        hash: expect.stringMatching(/^[0-9a-f]{64}$/),
        checkbox:
          "I am authorized to send this organization's source code to Anthropic under our agreement with them.",
        terms_url: expect.stringContaining("anthropic.com"),
      });
      const all = JSON.stringify(text.sections);
      expect(all).toContain("claude-opus-5-5");
      expect(all).toContain(anthropic.url);
      expect(all).toContain("1 hour");
      expect(all).toContain("cannot recall");
      expect(
        (await call("GET", `/consent_text${q}`, moderator)).statusCode,
      ).toBe(403);
    });

    it("lists every consent as history for ADMINs", async () => {
      const id = await create();
      await call("PATCH", `/${id}`, admin, {
        model: "claude-sonnet-5-5",
        consent: CONSENT,
      });
      const res = await call("GET", `/${id}/consents`);
      expect(res.statusCode).toBe(200);
      expect(res.json().data.map((c: { model: string }) => c.model)).toEqual([
        "claude-sonnet-5-5",
        "claude-opus-5-5",
      ]);
      expect((await call("GET", `/${id}/consents`, moderator)).statusCode).toBe(
        403,
      );
    });
  });
  describe("scans", () => {
    let projectId: string;
    let otherProjectId: string;

    const scansOf = (project: string) =>
      `/org/${admin.organization.id}/projects/${project}/ai_scans`;

    const start = (endpointId: string, project = projectId) =>
      testHelper.makeAuthenticatedRequest(
        "POST",
        scansOf(project),
        moderator.accessToken,
        { mode: "companion", endpoint_id: endpointId },
      );

    const newProject = async (name: string): Promise<string> => {
      const created = await testHelper.makeAuthenticatedRequest(
        "POST",
        `/org/${admin.organization.id}/projects`,
        admin.accessToken,
        { name, description: "" },
      );
      const id = created.json().id as string;
      const analysis = await db()
        .getRepository(Analysis)
        .save({
          created_on: new Date(),
          config: {},
          stage: 0,
          status: AnalysisStatus.COMPLETED,
          steps: [],
          branch: "main",
          commit_hash: "abc123",
          project: { id },
          organization: { id: admin.organization.id },
        } as unknown as Analysis);
      await db()
        .getRepository(Result)
        .save({
          analysis,
          plugin: "js-sbom",
          result: {} as never,
          created_on: new Date(),
        });
      return id;
    };

    // An active scan as the service leaves it, on the given endpoint.
    const activeScan = async (
      endpointId: string,
      kind: "anthropic" | "ollama",
      project = projectId,
      status = AiScanStatus.RUNNING,
    ): Promise<string> => {
      const saved = await db()
        .getRepository(AiScan)
        .save({
          organization: { id: admin.organization.id },
          project: { id: project },
          mode: "companion",
          status,
          endpoint_row: { id: endpointId },
          endpoint: { id: endpointId, kind, model: "m" },
          created_on: new Date(),
        } as unknown as AiScan);
      return saved.id;
    };

    const scan = (id: string) =>
      db().getRepository(AiScan).findOneByOrFail({ id });

    const ollama = async (): Promise<string> => {
      const res = await call("POST", "", admin, {
        name: "Lab",
        kind: "ollama",
        model: "qwen4-35b-a3b-scan:128k",
        base_url: "http://127.0.0.1:11434",
      });
      const id = res.json().id as string;
      // Nothing serves that URL here; treat it as checked so scans can start on it.
      await db()
        .getRepository(AiScanEndpoint)
        .update(id, { status: AiScanEndpointStatus.OK });
      return id;
    };

    beforeEach(async () => {
      await db()
        .getRepository(Organization)
        .update(admin.organization.id, { ai_scans_enabled: true });
      projectId = await newProject("hosted");
      otherProjectId = await newProject("other");
    });

    it("pins the consent in the scan's settings and shows who consented on the scan", async () => {
      const id = await create();
      const res = await start(id);
      expect(res.statusCode).toBe(201);
      const consent = (await listed(id)).consent;
      const row = await scan(res.json().id);
      expect(row.endpoint).toMatchObject({ consentId: consent.id });
      const view = await testHelper.makeAuthenticatedRequest(
        "GET",
        `${scansOf(projectId)}/${row.id}`,
        member.accessToken,
      );
      expect(view.json().data.consent).toEqual({
        id: consent.id,
        given_by: "Ada Admin",
        given_on: consent.given_on,
      });
    });

    it("withdrawal disables the endpoint and stops its active scans with the reason", async () => {
      const id = await create();
      const running = await activeScan(id, "anthropic");
      const queued = await activeScan(
        id,
        "anthropic",
        otherProjectId,
        AiScanStatus.QUEUED,
      );
      const res = await call("DELETE", `/${id}/consent`);
      expect(res.statusCode).toBe(200);

      expect(await listed(id)).toMatchObject({
        consent_state: "withdrawn",
        consent: {
          withdrawn_by: "Ada Admin",
          withdrawn_on: expect.any(String),
        },
      });
      expect(await scan(running)).toMatchObject({
        stop_requested: true,
        stop_reason: "Consent withdrawn.",
      });
      expect(await scan(queued)).toMatchObject({
        status: AiScanStatus.STOPPED,
        stop_reason: "Consent withdrawn.",
      });
      expect(await auditEntries(admin, "AiScanConsentWithdrawn")).toEqual([
        expect.objectContaining({ action_class: "AiScan", action_severity: 2 }),
      ]);
      const refused = await start(id, otherProjectId);
      expect(refused.statusCode).toBe(409);
      expect(refused.json().error_code).toBe("AiScanEndpointConsentRequired");

      // Consenting again re-enables it.
      const again = await call("POST", `/${id}/consent`, admin, CONSENT);
      expect(again.statusCode).toBe(201);
      expect((await listed(id)).consent_state).toBe("given");
      expect((await start(id, otherProjectId)).statusCode).toBe(201);
    });

    it("a consent text version bump blocks new starts until renewed and leaves running scans alone", async () => {
      const id = await create();
      const running = await activeScan(id, "anthropic", otherProjectId);
      await consents().update(
        { endpoint: { id } },
        { text_version: VERSION - 1 },
      );

      expect((await listed(id)).consent_state).toBe("needs_renewal");
      const refused = await start(id);
      expect(refused.statusCode).toBe(409);
      expect(refused.json().error_code).toBe("AiScanEndpointConsentRequired");
      expect(await scan(running)).toMatchObject({
        status: AiScanStatus.RUNNING,
        stop_requested: false,
      });

      expect(
        (await call("POST", `/${id}/consent`, admin, CONSENT)).statusCode,
      ).toBe(201);
      expect((await listed(id)).consent_state).toBe("given");
      expect((await start(id)).statusCode).toBe(201);
    });

    it("only ADMINs give or withdraw consent, and local endpoints have none", async () => {
      const id = await create();
      expect(
        (await call("DELETE", `/${id}/consent`, moderator)).statusCode,
      ).toBe(403);
      expect(
        (await call("POST", `/${id}/consent`, moderator, CONSENT)).statusCode,
      ).toBe(403);
      const local = await ollama();
      expect(
        (await call("POST", `/${local}/consent`, admin, CONSENT)).statusCode,
      ).toBe(404);
    });

    it("deleting the endpoint ends its consent", async () => {
      const id = await create();
      expect((await call("DELETE", `/${id}`)).statusCode).toBe(200);
      const [row] = await consents().find({ where: { endpoint: { id } } });
      expect(row!.withdrawn_on).not.toBeNull();
    });

    describe("the project opt-out", () => {
      const settings = (allow: boolean, user: TestUser = admin) =>
        testHelper.makeAuthenticatedRequest(
          "PATCH",
          `/org/${admin.organization.id}/projects/${projectId}/settings`,
          user.accessToken,
          { allow_hosted_ai_scans: allow },
        );

      it("allows hosted scans by default and shows the setting on the project", async () => {
        const res = await testHelper.makeAuthenticatedRequest(
          "GET",
          `/org/${admin.organization.id}/projects/${projectId}`,
          member.accessToken,
        );
        expect(res.json().data.allow_hosted_ai_scans).toBe(true);
      });

      it("blocks hosted starts and stops the project's active hosted scans only", async () => {
        const hostedId = await create();
        const localId = await ollama();
        const hostedHere = await activeScan(hostedId, "anthropic");
        const hostedThere = await activeScan(
          hostedId,
          "anthropic",
          otherProjectId,
        );

        expect((await settings(false, moderator)).statusCode).toBe(403);
        expect((await settings(false)).statusCode).toBe(200);

        expect(await scan(hostedHere)).toMatchObject({
          stop_requested: true,
          stop_reason: "Not allowed for this project.",
        });
        expect(await scan(hostedThere)).toMatchObject({
          stop_requested: false,
        });
        expect(
          await auditEntries(admin, "ProjectHostedAiScansChanged"),
        ).toEqual([
          expect.objectContaining({
            action_class: "AiScan",
            action_severity: 1,
            blame_on_email: admin.user.email,
            description: expect.stringContaining("hosted"),
          }),
        ]);

        // Let the stopped scan end, then try both kinds of endpoint.
        await db()
          .getRepository(AiScan)
          .update(hostedHere, { status: AiScanStatus.STOPPED });
        await db()
          .getRepository(AiScan)
          .update(hostedThere, { status: AiScanStatus.STOPPED });
        const refused = await start(hostedId);
        expect(refused.statusCode).toBe(409);
        expect(refused.json().error_code).toBe("AiScanHostedNotAllowed");
        expect((await start(localId)).statusCode).toBe(201);
      });

      it("leaves a local scan on the project running", async () => {
        const localId = await ollama();
        const local = await activeScan(localId, "ollama");
        expect((await settings(false)).statusCode).toBe(200);
        expect(await scan(local)).toMatchObject({ stop_requested: false });
      });
    });

    it("writes no key or source text into any audit entry", async () => {
      const id = await create();
      await call("DELETE", `/${id}/consent`);
      await call("POST", `/${id}/consent`, admin, CONSENT);
      const log = JSON.stringify(await readAuditLog(admin));
      expect(log).not.toContain(KEY);
      expect(log).not.toContain(KEY.slice(-4));
      expect(log).toContain("AiScanConsentGiven");
    });
  });
});
