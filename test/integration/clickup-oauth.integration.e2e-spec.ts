import { createHash } from "crypto";

import { MemberRole } from "../../src/base_modules/organizations/memberships/orgMembership.types";
import { testHelper, type TestUser } from "../utils/integration-test-helper";

const WEB_HOST = "https://codeclarity.example";
const REDIRECT_URI = `${WEB_HOST}/tickets/integrations/clickup/callback`;
const OAUTH_ENV = {
  WEB_HOST,
  CLICKUP_CLIENT_ID: "client-1",
  CLICKUP_CLIENT_SECRET: "secret-1",
};

describe("ClickUp OAuth state (e2e)", () => {
  let admin: TestUser;
  let fetchSpy: jest.SpyInstance;
  let exchangedCodes: string[];
  const saved: Record<string, string | undefined> = {};
  const realFetch = global.fetch;

  beforeAll(async () => {
    for (const [key, value] of Object.entries(OAUTH_ENV)) {
      saved[key] = process.env[key];
      process.env[key] = value;
    }
    await testHelper.setupTestApp();
  });

  afterAll(async () => {
    await testHelper.teardownTestApp();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  beforeEach(async () => {
    await testHelper.cleanDatabase();
    admin = await testHelper.createTestUser({
      email: "admin@oauth.com",
      role: MemberRole.ADMIN,
    });
    exchangedCodes = [];
    // Stands in for ClickUp's token endpoint.
    fetchSpy = jest
      .spyOn(global, "fetch")
      .mockImplementation(async (input, init) => {
        const url = new URL(
          input instanceof Request ? input.url : input.toString(),
        );
        if (url.origin !== "https://api.clickup.com") {
          return realFetch(input, init);
        }
        exchangedCodes.push(url.searchParams.get("code") ?? "");
        return Response.json({ access_token: "tok-1", token_type: "Bearer" });
      });
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  const start = async (
    user: TestUser = admin,
  ): Promise<{ statusCode: number; url: URL; state: string; body: any }> => {
    const response = await testHelper.makeAuthenticatedRequest(
      "GET",
      `/org/${user.organization.id}/tickets/integrations/clickup/oauth/url`,
      user.accessToken,
    );
    const data = response.json().data as
      { url: string; state: string } | undefined;
    return {
      statusCode: response.statusCode,
      url: new URL(data?.url ?? "https://invalid"),
      state: data?.state ?? "",
      body: response.json(),
    };
  };

  const finish = (body: Record<string, unknown>, user: TestUser = admin) =>
    testHelper.makeAuthenticatedRequest(
      "POST",
      `/org/${user.organization.id}/tickets/integrations/clickup/oauth/callback`,
      user.accessToken,
      body,
    );

  it("gives each connection its own state, in the URL, with this instance's redirect", async () => {
    const first = await start();
    const second = await start();

    expect(first.statusCode).toBe(200);
    expect(first.state).toMatch(/^[\w-]{43}$/);
    expect(second.state).not.toBe(first.state);
    expect(first.state).not.toBe(admin.organization.id);
    expect(first.url.searchParams.get("state")).toBe(first.state);
    expect(first.url.searchParams.get("redirect_uri")).toBe(REDIRECT_URI);
  });

  it("stores only the hash of the state", async () => {
    const { state } = await start();

    const rows: { state_hash: string }[] = await testHelper
      .getDataSource()
      .query(`SELECT state_hash FROM oauth_state`);

    expect(rows).toEqual([
      { state_hash: createHash("sha256").update(state).digest("hex") },
    ]);
  });

  it("gives the redirect URL to register in ClickUp", async () => {
    const started = await start();
    const shown = await testHelper.makeAuthenticatedRequest(
      "GET",
      `/org/${admin.organization.id}/tickets/integrations/clickup/oauth/redirect-uri`,
      admin.accessToken,
    );

    expect(started.body.data.redirect_uri).toBe(REDIRECT_URI);
    expect(shown.statusCode).toBe(200);
    expect(shown.json().data).toEqual({ redirect_uri: REDIRECT_URI });
  });

  it("ignores a redirect_uri the caller sends", async () => {
    const response = await testHelper.makeAuthenticatedRequest(
      "GET",
      `/org/${admin.organization.id}/tickets/integrations/clickup/oauth/url?redirect_uri=${encodeURIComponent("https://evil.example/cb")}`,
      admin.accessToken,
    );

    const url = new URL(response.json().data.url as string);
    expect(url.searchParams.get("redirect_uri")).toBe(REDIRECT_URI);
  });

  it("exchanges the code once for the right state", async () => {
    const { state } = await start();

    const first = await finish({ code: "code-1", state });
    const again = await finish({ code: "code-2", state });

    expect(first.statusCode).toBe(201);
    expect(first.json().data).toEqual({ access_token: "tok-1" });
    expect(again.statusCode).toBe(400);
    expect(exchangedCodes).toEqual(["code-1"]);
  });

  it("refuses a missing or unknown state without calling ClickUp", async () => {
    await start();

    const missing = await finish({ code: "code-1" });
    const unknown = await finish({ code: "code-1", state: "not-a-state" });

    expect(missing.statusCode).toBe(400);
    expect(unknown.statusCode).toBe(400);
    expect(unknown.json().error_message).toContain("Connect again");
    expect(exchangedCodes).toEqual([]);
  });

  it("refuses a state another admin started", async () => {
    const other = await testHelper.createTestUser({
      email: "other@oauth.com",
      role: MemberRole.ADMIN,
      organization: admin.organization,
    });
    const { state } = await start(other);

    const response = await finish({ code: "code-1", state });

    expect(response.statusCode).toBe(400);
    expect(exchangedCodes).toEqual([]);
  });

  it("refuses a state started for another organization", async () => {
    const outsider = await testHelper.createTestUser({
      email: "outsider@oauth.com",
      role: MemberRole.ADMIN,
      orgName: "Other Organization",
    });
    const { state } = await start();
    await testHelper
      .getDataSource()
      .query(`UPDATE oauth_state SET "organizationId" = $1`, [
        outsider.organization.id,
      ]);

    const response = await finish({ code: "code-1", state });

    expect(response.statusCode).toBe(400);
    expect(exchangedCodes).toEqual([]);
  });

  it("refuses an expired state", async () => {
    const { state } = await start();
    await testHelper
      .getDataSource()
      .query(`UPDATE oauth_state SET expires_on = now() - interval '1 minute'`);

    const response = await finish({ code: "code-1", state });

    expect(response.statusCode).toBe(400);
    expect(exchangedCodes).toEqual([]);
  });

  it("gives a state ten minutes by the database clock", async () => {
    await start();

    const [row]: { minutes: number }[] = await testHelper
      .getDataSource()
      .query(
        `SELECT extract(epoch FROM expires_on - created_on) / 60 AS minutes FROM oauth_state`,
      );

    expect(Number(row?.minutes)).toBe(10);
  });

  it("clears every admin's expired states when a connection starts", async () => {
    const other = await testHelper.createTestUser({
      email: "other@oauth.com",
      role: MemberRole.ADMIN,
      organization: admin.organization,
    });
    await start(other);
    await testHelper
      .getDataSource()
      .query(`UPDATE oauth_state SET expires_on = now() - interval '1 minute'`);

    await start();
    const rows: { userId: string }[] = await testHelper
      .getDataSource()
      .query(`SELECT "userId" FROM oauth_state`);

    expect(rows).toEqual([{ userId: admin.user.id }]);
  });
});
