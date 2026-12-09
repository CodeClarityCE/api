import {
  Analysis,
  AnalysisStatus,
} from "../../src/base_modules/analyses/analysis.entity";
import { MemberRole } from "../../src/base_modules/organizations/memberships/orgMembership.types";
import { Organization } from "../../src/base_modules/organizations/organization.entity";
import { loadSecretsCipher } from "../../src/base_modules/secrets/secrets-cipher";
import { AiScan } from "../../src/codeclarity_modules/ai_scans/ai-scan.entity";
import { AiScanEndpoint } from "../../src/codeclarity_modules/ai_scans/ai-scan-endpoint.entity";
import { AiScanStatus } from "../../src/codeclarity_modules/ai_scans/ai-scans.types";
import { Result } from "../../src/codeclarity_modules/results/result.entity";
import { AnthropicStub } from "../utils/anthropic-stub";
import { auditEntries } from "../utils/audit-log";
import { testHelper, type TestUser } from "../utils/integration-test-helper";

// Made-up keys shaped like real ones, built at run time so the secret scan skips them.
const KEY = ["sk", "ant", "api03", "good-test-value"].join("-");
const NEW_KEY = ["sk", "ant", "api03", "replaced-value-WXYZ"].join("-");
const OPUS_PRICES = { input: 4, output: 20, cache_write: 8, cache_read: 0.2 };

describe("Anthropic AI scan endpoints (integration)", () => {
  let admin: TestUser;
  let moderator: TestUser;
  let member: TestUser;
  let base: string;
  const anthropic = new AnthropicStub();
  const allowed = process.env["AI_SCAN_ALLOWED_PRIVATE_HOSTS"];

  const endpoints = () =>
    testHelper.getDataSource().getRepository(AiScanEndpoint);

  const body = (overrides: Record<string, unknown> = {}) => ({
    name: "Hosted Claude",
    kind: "anthropic",
    api_key: KEY,
    base_url: anthropic.url,
    max_cost_per_scan_usd: 25,
    consent: { authorized: true, text_version: 1 },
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
    const res = await call("POST", "", admin, body(overrides));
    expect(res.statusCode).toBe(201);
    return res.json().id as string;
  };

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
    anthropic.key = KEY;
    admin = await testHelper.createTestUser({
      email: "admin@ai-hosted.test",
      password: "AdminPassword123!",
      firstName: "Ad",
      lastName: "Min",
      orgName: "AI Hosted Org",
      role: MemberRole.ADMIN,
    });
    moderator = await testHelper.createTestUser({
      email: "moderator@ai-hosted.test",
      password: "ModeratorPassword123!",
      firstName: "Mo",
      lastName: "Derator",
      organization: admin.organization,
      role: MemberRole.MODERATOR,
    });
    member = await testHelper.createTestUser({
      email: "member@ai-hosted.test",
      password: "MemberPassword123!",
      firstName: "Mem",
      lastName: "Ber",
      organization: admin.organization,
      role: MemberRole.USER,
    });
    base = `/org/${admin.organization.id}/ai_scan_endpoints`;
  });

  describe("the key", () => {
    it("stores the key encrypted and shows only its last 4 characters", async () => {
      const id = await create();
      const row = await endpoints().findOneByOrFail({ id });
      expect(JSON.stringify(row)).not.toContain(KEY);
      expect(
        loadSecretsCipher().decrypt(
          {
            keyId: row.key_id!,
            nonce: row.key_nonce!,
            ciphertext: row.key_ciphertext!,
          },
          `ai_scan_endpoint.key:${id}`,
        ),
      ).toBe(KEY);

      for (const user of [admin, moderator, member]) {
        const res = await call("GET", "", user);
        expect(res.statusCode).toBe(200);
        expect(res.body).not.toContain(KEY);
      }
      expect((await call("GET", "")).json().data).toEqual([
        {
          id,
          name: "Hosted Claude",
          kind: "anthropic",
          model: "claude-opus-5-5",
          measured: false,
          status: "ok",
          status_error: null,
          checked_at: expect.any(String),
          base_url: anthropic.url,
          context_length: null,
          max_concurrent_scans: 4,
          created_on: expect.any(String),
          api_key_last4: "alue",
          price_table: OPUS_PRICES,
          max_cost_per_scan_usd: 25,
          consent_state: "given",
          consent: expect.objectContaining({ model: "claude-opus-5-5" }),
        },
      ]);
      expect((await call("GET", "", member)).json().data).toEqual([
        {
          id,
          name: "Hosted Claude",
          kind: "anthropic",
          model: "claude-opus-5-5",
          measured: false,
        },
      ]);
    });

    it("replaces the key, audits it at High and keeps it out of every entry", async () => {
      const id = await create();
      const res = await call("PATCH", `/${id}`, admin, { api_key: NEW_KEY });
      expect(res.statusCode).toBe(200);
      const listed = (await call("GET", "")).json().data[0];
      expect(listed.api_key_last4).toBe("WXYZ");
      const row = await endpoints().findOneByOrFail({ id });
      expect(
        loadSecretsCipher().decrypt(
          {
            keyId: row.key_id!,
            nonce: row.key_nonce!,
            ciphertext: row.key_ciphertext!,
          },
          `ai_scan_endpoint.key:${id}`,
        ),
      ).toBe(NEW_KEY);

      const changed = await auditEntries(admin, "AiScanEndpointKeyChanged");
      expect(changed).toEqual([
        expect.objectContaining({ action_class: "AiScan", action_severity: 2 }),
      ]);
      const all = [
        ...(await auditEntries(admin, "AiScanEndpointCreated")),
        ...(await auditEntries(admin, "AiScanEndpointUpdated")),
        ...changed,
      ];
      for (const entry of all) {
        expect(entry.description).not.toContain(KEY);
        expect(entry.description).not.toContain(NEW_KEY);
        expect(entry.description).not.toContain("WXYZ");
      }
    });
  });

  describe("prices, cap and concurrency", () => {
    it("lists the release-shipped prices for known models", async () => {
      const res = await call("GET", "/anthropic_prices");
      expect(res.statusCode).toBe(200);
      expect(res.json().data).toMatchObject({
        default_model: "claude-opus-5-5",
        models: { "claude-opus-5-5": OPUS_PRICES },
      });
      expect((await call("GET", "/anthropic_prices", member)).statusCode).toBe(
        403,
      );
    });

    it("keeps an edited price table for a known model", async () => {
      const prices = { input: 3, output: 15, cache_write: 6, cache_read: 0.3 };
      const id = await create({ price_table: prices });
      expect((await endpoints().findOneByOrFail({ id })).price_table).toEqual(
        prices,
      );
    });

    it("needs a price table for an unknown model, a cost cap and a key", async () => {
      expect(
        (
          await call(
            "POST",
            "",
            admin,
            body({ model: "claude-experimental-9" }),
          )
        ).statusCode,
      ).toBe(400);
      expect(
        (
          await call(
            "POST",
            "",
            admin,
            body({ max_cost_per_scan_usd: undefined }),
          )
        ).statusCode,
      ).toBe(400);
      expect(
        (await call("POST", "", admin, body({ api_key: undefined })))
          .statusCode,
      ).toBe(400);
      const id = await create({
        model: "claude-experimental-9",
        price_table: OPUS_PRICES,
      });
      expect((await endpoints().findOneByOrFail({ id })).model).toBe(
        "claude-experimental-9",
      );
    });
  });

  describe("verify and test", () => {
    it("verifies the key and model with a model lookup", async () => {
      const ok = await call("POST", "/verify", admin, body());
      expect(ok.statusCode).toBe(200);
      expect(ok.json().data).toEqual({
        ok: true,
        error: null,
        version: null,
        context_length: null,
      });
      expect(anthropic.seenKeys.at(-1)).toBe(KEY);
    });

    it("fails verify on a bad key or an unknown model", async () => {
      const badKey = await call(
        "POST",
        "/verify",
        admin,
        body({ api_key: NEW_KEY }),
      );
      expect(badKey.json().data).toMatchObject({
        ok: false,
        error: expect.stringContaining("API key"),
      });
      expect(badKey.body).not.toContain(NEW_KEY);
      const unknown = await call(
        "POST",
        "/verify",
        admin,
        body({ model: "claude-nope", price_table: OPUS_PRICES }),
      );
      expect(unknown.json().data).toMatchObject({
        ok: false,
        error: expect.stringContaining("claude-nope"),
      });
    });

    it("sends a stored key only to the base URL it was saved with", async () => {
      const elsewhere = new AnthropicStub();
      await elsewhere.start();
      elsewhere.key = KEY;
      try {
        const id = await create();
        // The form leaves the key out to keep the stored one.
        const same = await call(
          "POST",
          "/verify",
          admin,
          body({ api_key: undefined, endpoint_id: id }),
        );
        expect(same.json().data).toMatchObject({ ok: true });

        const moved = await call(
          "POST",
          "/verify",
          admin,
          body({
            api_key: undefined,
            endpoint_id: id,
            base_url: elsewhere.url,
          }),
        );
        expect(moved.statusCode).toBe(400);
        expect(moved.json().error_code).toBe("AiScanEndpointKeyRequired");

        const kept = await call("PATCH", `/${id}`, admin, {
          base_url: elsewhere.url,
          consent: { authorized: true, text_version: 1 },
        });
        expect(kept.statusCode).toBe(400);
        expect(kept.json().error_code).toBe("AiScanEndpointKeyRequired");
        expect(elsewhere.seenKeys).toEqual([]);

        const given = await call("PATCH", `/${id}`, admin, {
          base_url: elsewhere.url,
          api_key: KEY,
          consent: { authorized: true, text_version: 1 },
        });
        expect(given.statusCode).toBeLessThan(300);
      } finally {
        await elsewhere.stop();
      }
    });

    it("tests a saved endpoint with its stored key", async () => {
      const id = await create();
      const ok = await call("POST", `/${id}/test`);
      expect(ok.json().data).toMatchObject({ ok: true });
      anthropic.key = "something-else";
      const failing = await call("POST", `/${id}/test`);
      expect(failing.json().data).toMatchObject({ ok: false });
      expect((await endpoints().findOneByOrFail({ id })).status).toBe(
        "failing",
      );
    });
  });

  describe("scans", () => {
    let projectId: string;
    let scansBase: string;

    beforeEach(async () => {
      await testHelper
        .getDataSource()
        .getRepository(Organization)
        .update(admin.organization.id, { ai_scans_enabled: true });
      const created = await testHelper.makeAuthenticatedRequest(
        "POST",
        `/org/${admin.organization.id}/projects`,
        admin.accessToken,
        { name: "hosted", description: "" },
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

    it("refuses to start a scan on a hosted endpoint without consent", async () => {
      const id = await create();
      expect((await call("DELETE", `/${id}/consent`)).statusCode).toBe(200);
      await endpoints().update(id, {
        status: "ok" as AiScanEndpoint["status"],
      });
      const res = await testHelper.makeAuthenticatedRequest(
        "POST",
        scansBase,
        moderator.accessToken,
        { mode: "companion", endpoint_id: id },
      );
      expect(res.statusCode).toBe(409);
      expect(res.json().error_code).toBe("AiScanEndpointConsentRequired");
      expect(
        await testHelper.getDataSource().getRepository(AiScan).count(),
      ).toBe(0);
    });

    it("shows a hosted scan's running cost against its cap to USERs", async () => {
      const id = await create();
      await testHelper
        .getDataSource()
        .getRepository(AiScan)
        .save({
          organization: { id: admin.organization.id },
          project: { id: projectId },
          mode: "companion",
          status: AiScanStatus.RUNNING,
          endpoint_row: { id },
          endpoint: {
            id,
            kind: "anthropic",
            model: "claude-opus-5-5",
            priceTable: OPUS_PRICES,
            maxCostPerScanUsd: 25,
          },
          cost_usd: 3.4567,
          created_on: new Date(),
        } as unknown as AiScan);
      const res = await testHelper.makeAuthenticatedRequest(
        "GET",
        scansBase,
        member.accessToken,
      );
      expect(res.statusCode).toBe(200);
      expect(res.json().data[0]).toMatchObject({
        cost_usd: 3.4567,
        cost_cap_usd: 25,
      });
    });
  });
});
