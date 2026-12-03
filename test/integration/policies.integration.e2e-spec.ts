import { MemberRole } from "../../src/base_modules/organizations/memberships/orgMembership.types";
import { testHelper, type TestUser } from "../utils/integration-test-helper";

const UNKNOWN_ID = "00000000-0000-4000-8000-000000000000";

describe("Policy error statuses (e2e)", () => {
  let admin: TestUser;

  beforeAll(async () => {
    await testHelper.setupTestApp();
  });

  afterAll(async () => {
    await testHelper.teardownTestApp();
  });

  beforeEach(async () => {
    await testHelper.cleanDatabase();
    admin = await testHelper.createTestUser({
      email: "admin@policies.com",
      password: "AdminPassword123!",
      orgName: "Policy Organization",
      role: MemberRole.ADMIN,
    });
  });

  const licensePolicy = (): string =>
    `/org/${admin.organization.id}/policies/license_policy`;

  it("GET of an unknown license policy returns 404", async () => {
    const response = await testHelper.makeAuthenticatedRequest(
      "GET",
      `${licensePolicy()}/${UNKNOWN_ID}`,
      admin.accessToken,
    );

    expect(response.statusCode).toBe(404);
    expect(response.json().error_code).toBe("EntityNotFound");
  });

  it("GET of a malformed license policy id returns 400", async () => {
    const response = await testHelper.makeAuthenticatedRequest(
      "GET",
      `${licensePolicy()}/not-a-uuid`,
      admin.accessToken,
    );

    expect(response.statusCode).toBe(400);
    expect(response.json().error_code).toBe("ValidationFailed");
  });

  it("a malformed organization id returns 400 on the policy list", async () => {
    const response = await testHelper.makeAuthenticatedRequest(
      "GET",
      "/org/not-a-uuid/policies/license_policy",
      admin.accessToken,
    );

    expect(response.statusCode).toBe(400);
    expect(response.json().error_code).toBe("ValidationFailed");
  });

  it.each([
    ["GET", ""],
    ["POST", ""],
    ["GET", `/${UNKNOWN_ID}`],
    ["PATCH", `/${UNKNOWN_ID}`],
    ["DELETE", `/${UNKNOWN_ID}`],
  ] as const)(
    "%s %s on the retired vulnerability policy routes returns 404",
    async (method, path) => {
      const response = await testHelper.makeAuthenticatedRequest(
        method,
        `/org/${admin.organization.id}/policies/vulnerability_policy${path}`,
        admin.accessToken,
        method === "GET" || method === "DELETE" ? undefined : {},
      );

      expect(response.statusCode).toBe(404);
    },
  );

  it("lists license policies in name order", async () => {
    for (const name of ["Zeta policy", "Alpha policy", "Mid policy"]) {
      const created = await testHelper.makeAuthenticatedRequest(
        "POST",
        licensePolicy(),
        admin.accessToken,
        {
          name,
          description: "",
          type: "BLACKLIST",
          licenses: [],
          default: false,
        },
      );
      expect(created.statusCode).toBe(201);
    }

    const response = await testHelper.makeAuthenticatedRequest(
      "GET",
      licensePolicy(),
      admin.accessToken,
    );

    expect(
      (response.json().data as { name: string }[]).map((p) => p.name),
    ).toEqual(["Alpha policy", "Mid policy", "Zeta policy"]);
  });
});
