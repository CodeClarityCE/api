import { MemberRole } from "../../src/base_modules/organizations/memberships/orgMembership.types";
import { Organization } from "../../src/base_modules/organizations/organization.entity";
import { User } from "../../src/base_modules/users/users.entity";
import { testHelper, type TestUser } from "../utils/integration-test-helper";

const PASSWORD = "TestPassword123!";

describe("Account deletion (e2e)", () => {
  beforeAll(async () => {
    await testHelper.setupTestApp();
  });

  afterAll(async () => {
    await testHelper.teardownTestApp();
  });

  beforeEach(async () => {
    await testHelper.cleanDatabase();
  });

  const users = () => testHelper.getDataSource().getRepository(User);
  const orgs = () => testHelper.getDataSource().getRepository(Organization);

  // A user as registration makes them: the owner of their own personal organization.
  async function registered(email: string): Promise<TestUser> {
    const account = await testHelper.createTestUser({
      email,
      password: PASSWORD,
      orgName: `${email} personal`,
      role: MemberRole.OWNER,
    });
    await orgs().update({ id: account.organization.id }, { personal: true });
    return account;
  }

  function deleteAccount(account: TestUser): Promise<any> {
    return testHelper.makeAuthenticatedRequest(
      "DELETE",
      "/users/@self",
      account.accessToken,
      { password: PASSWORD },
    );
  }

  function addProject(account: TestUser, orgId: string): Promise<any> {
    return testHelper.makeAuthenticatedRequest(
      "POST",
      `/org/${orgId}/projects`,
      account.accessToken,
      { name: `project-${Date.now()}`, description: "" },
    );
  }

  it("deletes a registered user with their personal organization", async () => {
    const account = await registered("alice@example.com");

    const res = await deleteAccount(account);

    expect(res.statusCode).toBe(200);
    expect(await users().findOneBy({ id: account.user.id })).toBeNull();
    expect(await orgs().findOneBy({ id: account.organization.id })).toBeNull();
  });

  it("refuses the last owner of a shared organization and names it", async () => {
    const account = await registered("owner@example.com");
    const shared = await testHelper.createTestUser({
      email: "founder@example.com",
      orgName: "Shared Org",
      role: MemberRole.OWNER,
    });
    // The founder hands the organization over, so the account is its only owner.
    await testHelper.addMembership(
      account.user,
      shared.organization,
      MemberRole.OWNER,
    );
    await testHelper
      .getDataSource()
      .query(
        `DELETE FROM organization_memberships WHERE "userId" = $1 AND "organizationId" = $2`,
        [shared.user.id, shared.organization.id],
      );
    await testHelper.addMembership(
      shared.user,
      shared.organization,
      MemberRole.USER,
    );

    const res = await deleteAccount(account);

    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expect(res.statusCode).toBeLessThan(500);
    expect(res.payload).toContain("Shared Org");
    expect(await users().findOneBy({ id: account.user.id })).not.toBeNull();
    const memberships = await testHelper
      .getDataSource()
      .query(`SELECT 1 FROM organization_memberships WHERE "userId" = $1`, [
        account.user.id,
      ]);
    expect(memberships).toHaveLength(2);
  });

  it("keeps the projects the user added to a shared organization", async () => {
    const shared = await testHelper.createTestUser({
      email: "owner@shared.com",
      orgName: "Shared Org",
      role: MemberRole.OWNER,
    });
    const account = await registered("member@example.com");
    await testHelper.addMembership(
      account.user,
      shared.organization,
      MemberRole.ADMIN,
    );
    const created = await addProject(account, shared.organization.id);
    expect(created.statusCode).toBe(201);
    const projectId = JSON.parse(created.payload).id;

    const res = await deleteAccount(account);

    expect(res.statusCode).toBe(200);
    const kept = await testHelper
      .getDataSource()
      .query(`SELECT "addedById" FROM project WHERE id = $1`, [projectId]);
    expect(kept).toEqual([{ addedById: null }]);
  });
});
