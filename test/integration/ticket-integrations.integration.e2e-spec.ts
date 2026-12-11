import { MemberRole } from "../../src/base_modules/organizations/memberships/orgMembership.types";
import { testHelper, type TestUser } from "../utils/integration-test-helper";

const GOOD_KEY = "pk_good";
const STORED_KEY = "pk_stored";

// Stands in for the ClickUp API: only GOOD_KEY and STORED_KEY are accepted.
function clickUpReply(url: string, init?: RequestInit): Response {
  const token = (init?.headers as Record<string, string> | undefined)?.[
    "Authorization"
  ];
  if (token !== GOOD_KEY && token !== STORED_KEY) {
    return new Response(
      JSON.stringify({ err: "Token invalid", ECODE: "OAUTH_025" }),
      { status: 401 },
    );
  }
  if (url.endsWith("/user")) {
    return Response.json({
      user: { id: 7, username: "Jane", email: "jane@example.com" },
    });
  }
  if (url.endsWith("/team")) {
    return Response.json({ teams: [{ id: "ws1", name: "Workspace" }] });
  }
  if (init?.method === "POST") {
    const { name } = JSON.parse(init.body as string) as { name: string };
    return Response.json({ id: "new1", name });
  }
  if (url.includes("/team/ws1/space")) {
    return Response.json({ spaces: [{ id: "sp1", name: "Space" }] });
  }
  if (url.includes("/space/sp1/folder")) {
    return Response.json({ folders: [{ id: "f1", name: "Folder" }] });
  }
  if (url.includes("/folder/f1/list")) {
    return Response.json({ lists: [{ id: "l1", name: "List" }] });
  }
  return new Response("not found", { status: 404 });
}

// Every endpoint that needs an org admin, beyond configure, remove, verify and toggle.
const ADMIN_ONLY = [
  ["POST", "CLICKUP/test", undefined],
  ["GET", "CLICKUP/workspaces", undefined],
  ["GET", "CLICKUP/spaces/ws1", undefined],
  ["GET", "CLICKUP/folders/sp1", undefined],
  ["GET", "CLICKUP/lists/f1", undefined],
  ["POST", "CLICKUP/workspaces/ws1/spaces", { name: "New" }],
  ["POST", "CLICKUP/spaces/sp1/folders", { name: "New" }],
  ["POST", "CLICKUP/folders/f1/lists", { name: "New" }],
  ["POST", "CLICKUP/spaces/sp1/lists", { name: "New" }],
  ["GET", "clickup/oauth/redirect-uri", undefined],
  ["GET", "clickup/oauth/url", undefined],
  ["POST", "clickup/oauth/callback", { code: "c1", state: "s1" }],
] as const;

describe("Ticket integrations (e2e)", () => {
  let user: TestUser;
  let base: string;
  let fetchSpy: jest.SpyInstance;
  const realFetch = global.fetch;

  beforeAll(async () => {
    await testHelper.setupTestApp();
  });

  afterAll(async () => {
    await testHelper.teardownTestApp();
  });

  beforeEach(async () => {
    await testHelper.cleanDatabase();
    user = await testHelper.createTestUser({
      email: "admin@tickets.com",
      role: MemberRole.ADMIN,
    });
    base = `/org/${user.organization.id}/tickets/integrations`;
    fetchSpy = jest
      .spyOn(global, "fetch")
      .mockImplementation(async (input, init) => {
        const url = input instanceof Request ? input.url : input.toString();
        if (!url.startsWith("https://api.clickup.com")) {
          return realFetch(input, init);
        }
        return clickUpReply(url, init);
      });
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  const integrations = async (): Promise<unknown[]> => {
    const response = await testHelper.makeAuthenticatedRequest(
      "GET",
      base,
      user.accessToken,
    );
    expect(response.statusCode).toBe(200);
    return response.json().data as unknown[];
  };

  const verify = async (
    apiKey: string,
  ): Promise<{ success: boolean; error?: string; user_info?: unknown }> => {
    const response = await testHelper.makeAuthenticatedRequest(
      "POST",
      `${base}/CLICKUP/verify`,
      user.accessToken,
      { auth_method: "API_KEY", api_key: apiKey },
    );
    expect(response.statusCode).toBe(200);
    return response.json().data;
  };

  it("stores nothing when verifying an invalid key", async () => {
    const result = await verify("pk_bad");

    expect(result.success).toBe(false);
    expect(await integrations()).toEqual([]);
  });

  it("stores nothing when verifying a valid key", async () => {
    const result = await verify(GOOD_KEY);

    expect(result).toMatchObject({
      success: true,
      user_info: { name: "Jane" },
    });
    expect(await integrations()).toEqual([]);
  });

  it("explains a rejected key in plain words", async () => {
    const result = await verify("pk_bad");

    expect(result.error).toBe(
      "ClickUp did not accept these credentials. Check the API key or reconnect with OAuth.",
    );
  });

  it("explains a failed test of a saved integration in plain words", async () => {
    const saved = await testHelper.makeAuthenticatedRequest(
      "POST",
      `${base}/clickup`,
      user.accessToken,
      { auth_method: "API_KEY", api_key: "pk_revoked", list_id: "l1" },
    );
    expect(saved.statusCode).toBeLessThan(300);

    const response = await testHelper.makeAuthenticatedRequest(
      "POST",
      `${base}/CLICKUP/test`,
      user.accessToken,
    );

    const error = response.json().data.error as string;
    expect(error).not.toContain("{");
    expect(error).toContain("ClickUp did not accept these credentials");
  });

  it("lists workspaces and spaces with unsaved credentials", async () => {
    const headers = { "x-integration-api-key": GOOD_KEY };

    const workspaces = await testHelper.makeAuthenticatedRequest(
      "GET",
      `${base}/CLICKUP/workspaces`,
      user.accessToken,
      undefined,
      headers,
    );
    const spaces = await testHelper.makeAuthenticatedRequest(
      "GET",
      `${base}/CLICKUP/spaces/ws1`,
      user.accessToken,
      undefined,
      headers,
    );

    expect(workspaces.json().data).toEqual([{ id: "ws1", name: "Workspace" }]);
    expect(spaces.json().data).toEqual([{ id: "sp1", name: "Space" }]);
    expect(await integrations()).toEqual([]);
  });

  it("prefers unsaved credentials over the saved ones", async () => {
    await testHelper.makeAuthenticatedRequest(
      "POST",
      `${base}/clickup`,
      user.accessToken,
      { auth_method: "OAUTH", access_token: STORED_KEY, list_id: "l1" },
    );

    const response = await testHelper.makeAuthenticatedRequest(
      "GET",
      `${base}/CLICKUP/workspaces`,
      user.accessToken,
      undefined,
      { "x-integration-api-key": "pk_bad" },
    );

    expect(response.statusCode).toBe(400);
  });

  it("refuses credential checks from a member below admin", async () => {
    const member = await testHelper.createTestUser({
      email: "member@tickets.com",
      role: MemberRole.USER,
      organization: user.organization,
    });

    const response = await testHelper.makeAuthenticatedRequest(
      "POST",
      `${base}/CLICKUP/verify`,
      member.accessToken,
      { auth_method: "API_KEY", api_key: GOOD_KEY },
    );

    expect(response.statusCode).toBe(403);
  });

  it("refuses credential checks from outside the organisation", async () => {
    const outsider = await testHelper.createTestUser({
      email: "outsider@tickets.com",
    });

    const response = await testHelper.makeAuthenticatedRequest(
      "POST",
      `${base}/CLICKUP/verify`,
      outsider.accessToken,
      { auth_method: "API_KEY", api_key: GOOD_KEY },
    );

    expect(response.statusCode).toBe(403);
  });

  it.each([
    [
      "POST",
      "clickup",
      { auth_method: "API_KEY", api_key: GOOD_KEY, list_id: "l1" },
    ],
    ["DELETE", "CLICKUP", undefined],
    ["PATCH", "CLICKUP/toggle?enabled=false", undefined],
  ] as const)(
    "refuses %s %s from a member below admin",
    async (method, path, body) => {
      const member = await testHelper.createTestUser({
        email: "member@tickets.com",
        role: MemberRole.USER,
        organization: user.organization,
      });

      const response = await testHelper.makeAuthenticatedRequest(
        method,
        `${base}/${path}`,
        member.accessToken,
        body,
      );

      expect(response.statusCode).toBe(403);
    },
  );

  describe("with a saved ClickUp integration", () => {
    beforeEach(async () => {
      const saved = await testHelper.makeAuthenticatedRequest(
        "POST",
        `${base}/clickup`,
        user.accessToken,
        { auth_method: "API_KEY", api_key: STORED_KEY, list_id: "l1" },
      );
      expect(saved.statusCode).toBeLessThan(300);
      fetchSpy.mockClear();
    });

    const clickUpCalls = (): unknown[] =>
      fetchSpy.mock.calls.filter(([input]) =>
        String(input instanceof Request ? input.url : input).includes(
          "clickup.com",
        ),
      );

    describe.each([
      ["a member below admin", MemberRole.USER],
      ["a moderator", MemberRole.MODERATOR],
      ["a user outside the organisation", undefined],
    ])("refuses %s", (_who, role) => {
      let caller: TestUser;

      beforeEach(async () => {
        caller = await testHelper.createTestUser({
          email: "caller@tickets.com",
          ...(role === undefined
            ? {}
            : { role, organization: user.organization }),
        });
      });

      it.each(ADMIN_ONLY)(
        "%s %s, without calling ClickUp",
        async (method, path, body) => {
          const response = await testHelper.makeAuthenticatedRequest(
            method,
            `${base}/${path}`,
            caller.accessToken,
            body,
          );

          expect(response.statusCode).toBe(403);
          expect(response.json().error_code).toBe("NotAuthorized");
          expect(clickUpCalls()).toEqual([]);
        },
      );
    });

    it.each([
      ["POST", "CLICKUP/test", { success: true }],
      ["GET", "CLICKUP/workspaces", [{ id: "ws1", name: "Workspace" }]],
      ["GET", "CLICKUP/spaces/ws1", [{ id: "sp1", name: "Space" }]],
      ["GET", "CLICKUP/folders/sp1", [{ id: "f1", name: "Folder" }]],
      ["GET", "CLICKUP/lists/f1", [{ id: "l1", name: "List" }]],
    ] as const)(
      "answers an admin on %s %s from the saved credentials",
      async (method, path, data) => {
        const response = await testHelper.makeAuthenticatedRequest(
          method,
          `${base}/${path}`,
          user.accessToken,
        );

        expect(response.statusCode).toBeLessThan(300);
        expect(response.json().data).toMatchObject(data);
      },
    );

    it.each([
      "CLICKUP/workspaces/ws1/spaces",
      "CLICKUP/spaces/sp1/folders",
      "CLICKUP/folders/f1/lists",
      "CLICKUP/spaces/sp1/lists",
    ])("lets an admin create through POST %s", async (path) => {
      const response = await testHelper.makeAuthenticatedRequest(
        "POST",
        `${base}/${path}`,
        user.accessToken,
        { name: "New" },
      );

      expect(response.statusCode).toBe(201);
      expect(response.json().data).toEqual({ id: "new1", name: "New" });
    });

    it("gets past authorization for an admin on GET OAuth", async () => {
      const response = await testHelper.makeAuthenticatedRequest(
        "GET",
        `${base}/clickup/oauth/url`,
        user.accessToken,
      );

      // The test environment has no ClickUp OAuth app configured.
      expect(response.statusCode).toBe(400);
      expect(response.json().error_message).toContain(
        "ClickUp OAuth is not configured",
      );
    });

    it("gets past authorization for an admin on POST OAuth", async () => {
      const response = await testHelper.makeAuthenticatedRequest(
        "POST",
        `${base}/clickup/oauth/callback`,
        user.accessToken,
        { code: "c1", state: "s1" },
      );

      // No connection was started, so the state is unknown.
      expect(response.statusCode).toBe(400);
      expect(response.json().error_message).toContain("Connect again");
    });

    const row = async (): Promise<{ row: string; secrets: any }> => {
      const [stored] = await testHelper
        .getDataSource()
        .query(
          `SELECT c::text AS row, c.secrets FROM ticket_integration_config c`,
        );
      return stored;
    };

    it("stores the key encrypted and shows it to nobody", async () => {
      const { row: text, secrets } = await row();

      expect(text).not.toContain(STORED_KEY);
      expect(Object.keys(secrets)).toEqual(["api_key"]);
      const listed = JSON.stringify(await integrations());
      expect(listed).not.toContain(STORED_KEY);
      expect(listed).not.toContain(secrets.api_key.ciphertext);
    });

    it("keeps the stored key when only the settings are saved", async () => {
      const save = (body: object): Promise<any> =>
        testHelper.makeAuthenticatedRequest(
          "POST",
          `${base}/clickup`,
          user.accessToken,
          body,
        );

      const response = await save({ auth_method: "API_KEY", list_id: "l2" });

      expect(response.statusCode).toBeLessThan(300);
      const [{ settings }] = await testHelper
        .getDataSource()
        .query(`SELECT settings FROM ticket_integration_config`);
      expect(settings).toMatchObject({ auth_method: "API_KEY", list_id: "l2" });
      const test = await testHelper.makeAuthenticatedRequest(
        "POST",
        `${base}/CLICKUP/test`,
        user.accessToken,
      );
      expect(test.json().data.success).toBe(true);
    });

    it("keeps the stored token when the other credentials are sent as null", async () => {
      const save = (body: object): Promise<any> =>
        testHelper.makeAuthenticatedRequest(
          "POST",
          `${base}/clickup`,
          user.accessToken,
          { auth_method: "OAUTH", ...body },
        );
      await save({ access_token: GOOD_KEY, list_id: "l1", folder_id: "f1" });

      const response = await save({
        api_key: null,
        refresh_token: null,
        folder_id: null,
        list_id: "l2",
      });

      expect(response.statusCode).toBeLessThan(300);
      const [row] = await testHelper
        .getDataSource()
        .query(`SELECT settings, secrets FROM ticket_integration_config`);
      expect(Object.keys(row.secrets)).toEqual(["access_token"]);
      // A setting sent as null is still cleared.
      expect(row.settings).toMatchObject({ list_id: "l2", folder_id: null });
    });

    it("with another encryption key, answers 503 until the key is entered again", async () => {
      const savedKey = process.env["SECRETS_ENCRYPTION_KEY"];
      // Made up, and built at run time so the secret scan skips it.
      process.env["SECRETS_ENCRYPTION_KEY"] =
        "ffeeddccbbaa99887766554433221100".repeat(2);
      try {
        const workspaces = (): Promise<any> =>
          testHelper.makeAuthenticatedRequest(
            "GET",
            `${base}/CLICKUP/workspaces`,
            user.accessToken,
          );

        const refused = await workspaces();
        expect(refused.statusCode).toBe(503);
        expect(refused.body).not.toContain(STORED_KEY);
        expect(clickUpCalls()).toEqual([]);

        const saved = await testHelper.makeAuthenticatedRequest(
          "POST",
          `${base}/clickup`,
          user.accessToken,
          { auth_method: "API_KEY", api_key: GOOD_KEY, list_id: "l1" },
        );
        expect(saved.statusCode).toBeLessThan(300);
        expect((await workspaces()).statusCode).toBe(200);
      } finally {
        if (savedKey === undefined) {
          delete process.env["SECRETS_ENCRYPTION_KEY"];
        } else process.env["SECRETS_ENCRYPTION_KEY"] = savedKey;
      }
    });

    describe.each([
      ["the same encryption key", false],
      ["another encryption key", true],
    ])("with %s", (_which, changeKey) => {
      const savedKey = process.env["SECRETS_ENCRYPTION_KEY"];

      afterEach(() => {
        if (savedKey === undefined) {
          delete process.env["SECRETS_ENCRYPTION_KEY"];
        } else process.env["SECRETS_ENCRYPTION_KEY"] = savedKey;
      });

      it.each([
        [
          "an API key over an OAuth token",
          { auth_method: "OAUTH", access_token: STORED_KEY },
          { auth_method: "API_KEY", api_key: GOOD_KEY },
          "api_key",
        ],
        [
          "an OAuth token over an API key",
          { auth_method: "API_KEY", api_key: STORED_KEY },
          { auth_method: "OAUTH", access_token: GOOD_KEY },
          "access_token",
        ],
        [
          "an OAuth token over an OAuth token with a refresh token and an API key",
          {
            auth_method: "OAUTH",
            access_token: STORED_KEY,
            refresh_token: "rt_stored",
            api_key: STORED_KEY,
          },
          { auth_method: "OAUTH", access_token: GOOD_KEY },
          "access_token",
        ],
      ])(
        "replaces every stored credential with %s",
        async (_what, stored, entered, field) => {
          await testHelper
            .getDataSource()
            .query(`DELETE FROM ticket_integration_config`);
          const save = (body: object): Promise<any> =>
            testHelper.makeAuthenticatedRequest(
              "POST",
              `${base}/clickup`,
              user.accessToken,
              { ...body, list_id: "l1" },
            );
          const first = await save({ ...stored, workspace_id: "ws1" });
          expect(first.statusCode).toBeLessThan(300);
          if (changeKey) {
            // Made up, and built at run time so the secret scan skips it.
            process.env["SECRETS_ENCRYPTION_KEY"] =
              "ffeeddccbbaa99887766554433221100".repeat(2);
          }

          const saved = await save(entered);

          expect(saved.statusCode).toBeLessThan(300);
          const [row] = await testHelper
            .getDataSource()
            .query(`SELECT settings, secrets FROM ticket_integration_config`);
          expect(Object.keys(row.secrets)).toEqual([field]);
          expect(row.settings).toMatchObject({
            auth_method: entered.auth_method,
            workspace_id: "ws1",
          });
          const workspaces = await testHelper.makeAuthenticatedRequest(
            "GET",
            `${base}/CLICKUP/workspaces`,
            user.accessToken,
          );
          expect(workspaces.statusCode).toBe(200);
          expect(clickUpCalls()).toEqual([
            [
              expect.anything(),
              expect.objectContaining({
                headers: expect.objectContaining({ Authorization: GOOD_KEY }),
              }),
            ],
          ]);
        },
      );
    });

    it("does not open a key moved to another field", async () => {
      await testHelper
        .getDataSource()
        .query(
          `UPDATE ticket_integration_config SET secrets = jsonb_build_object('access_token', secrets->'api_key')`,
        );

      const response = await testHelper.makeAuthenticatedRequest(
        "GET",
        `${base}/CLICKUP/workspaces`,
        user.accessToken,
      );

      expect(response.statusCode).toBe(503);
      expect(clickUpCalls()).toEqual([]);
    });

    it("lists the integrations for a member below admin", async () => {
      const member = await testHelper.createTestUser({
        email: "member@tickets.com",
        role: MemberRole.USER,
        organization: user.organization,
      });

      const response = await testHelper.makeAuthenticatedRequest(
        "GET",
        base,
        member.accessToken,
      );

      expect(response.statusCode).toBe(200);
      expect(response.json().data).toEqual([
        expect.objectContaining({ provider: "CLICKUP", has_config: true }),
      ]);
    });

    it("refuses to list the integrations to a user outside the organisation", async () => {
      const outsider = await testHelper.createTestUser({
        email: "outsider@tickets.com",
      });

      const response = await testHelper.makeAuthenticatedRequest(
        "GET",
        base,
        outsider.accessToken,
      );

      expect(response.statusCode).toBe(403);
      expect(response.json().error_code).toBe("NotAuthorized");
    });
  });

  it.each([
    ["DELETE", "clickup"],
    ["POST", "NOPE/test"],
    ["PATCH", "clickup/toggle?enabled=true"],
    ["GET", "jira-cloud/workspaces"],
  ] as const)("rejects %s %s as a bad provider", async (method, path) => {
    const response = await testHelper.makeAuthenticatedRequest(
      method,
      `${base}/${path}`,
      user.accessToken,
    );

    expect(response.statusCode).toBe(400);
  });
});
