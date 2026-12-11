import { MemberRole } from "../../src/base_modules/organizations/memberships/orgMembership.types";
import { Organization } from "../../src/base_modules/organizations/organization.entity";
import { MembershipsRepository } from "../../src/base_modules/shared/repositories";
import { testHelper, type TestUser } from "../utils/integration-test-helper";

describe("Membership rules (e2e)", () => {
  let owner: TestUser;
  let outsider: TestUser;

  beforeAll(async () => {
    await testHelper.setupTestApp();
  });

  afterAll(async () => {
    await testHelper.teardownTestApp();
  });

  beforeEach(async () => {
    await testHelper.cleanDatabase();
    owner = await testHelper.createTestUser({
      email: "owner@rules.com",
      orgName: "Rules Org",
      role: MemberRole.OWNER,
    });
    outsider = await testHelper.createTestUser({
      email: "outsider@rules.com",
      orgName: "Outsider Org",
      role: MemberRole.OWNER,
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  function addMember(email: string, role: MemberRole): Promise<TestUser> {
    return testHelper.createTestUser({
      email,
      organization: owner.organization,
      role,
    });
  }

  describe("POST /org/:orgId/leave_org", () => {
    function leave(by: TestUser): Promise<any> {
      return testHelper.makeAuthenticatedRequest(
        "POST",
        `/org/${owner.organization.id}/leave_org`,
        by.accessToken,
      );
    }

    // Emails of the organization's members with the given role, or all of them.
    async function members(role?: MemberRole): Promise<string[]> {
      const rows: { email: string }[] = await testHelper.getDataSource().query(
        `SELECT u.email FROM organization_memberships m JOIN "user" u ON u.id = m."userId"
         WHERE m."organizationId" = $1 AND ($2::int IS NULL OR m.role = $2) ORDER BY u.email`,
        [owner.organization.id, role ?? null],
      );
      return rows.map((r) => r.email);
    }

    // Audit log entries about someone leaving the organization.
    async function leftEntries(): Promise<number> {
      const [row] = await testHelper
        .getDataSource()
        .query(
          `SELECT count(*)::int AS n FROM log WHERE organization_id = $1 AND action = 'OrganizationUserLeft'`,
          [owner.organization.id],
        );
      return row.n;
    }

    it("refuses the only owner, even when other members remain", async () => {
      await addMember("admin@rules.com", MemberRole.ADMIN);

      const response = await leave(owner);

      expect(response.statusCode).toBe(400);
      expect(response.json().error_code).toBe("CannotLeaveAsLastOwner");
      expect(await members()).toEqual(["admin@rules.com", "owner@rules.com"]);
      expect(await leftEntries()).toBe(0);
    });

    it("lets an owner leave when another owner remains", async () => {
      await addMember("second@rules.com", MemberRole.OWNER);

      const response = await leave(owner);

      expect(response.statusCode).toBe(201);
      expect(await members()).toEqual(["second@rules.com"]);
      expect(await leftEntries()).toBe(1);
    });

    it.each([MemberRole.ADMIN, MemberRole.MODERATOR, MemberRole.USER])(
      "lets a member with role %s leave",
      async (role) => {
        const member = await addMember("member@rules.com", role);

        const response = await leave(member);

        expect(response.statusCode).toBe(201);
        expect(await members()).toEqual(["owner@rules.com"]);
        expect(await leftEntries()).toBe(1);
      },
    );

    it("refuses to leave a personal organization", async () => {
      await testHelper
        .getDataSource()
        .getRepository(Organization)
        .update({ id: owner.organization.id }, { personal: true });

      const response = await leave(owner);

      expect(response.statusCode).toBe(400);
      expect(response.json().error_code).toBe("PersonalOrgCannotBeModified");
      expect(await members()).toEqual(["owner@rules.com"]);
      expect(await leftEntries()).toBe(0);
    });

    it("keeps one owner when the last two leave at the same time", async () => {
      const second = await addMember("second@rules.com", MemberRole.OWNER);
      // Pause each request between reading the owners and removing the membership.
      const memberships = testHelper.getApp().get(MembershipsRepository);
      const getOwnerIds = memberships.getOwnerIds.bind(memberships);
      jest
        .spyOn(memberships, "getOwnerIds")
        .mockImplementation(async (...args) => {
          const ids = await getOwnerIds(...args);
          await new Promise((resolve) => setTimeout(resolve, 300));
          return ids;
        });

      const responses = await Promise.all([leave(owner), leave(second)]);

      expect(responses.map((r) => r.statusCode).sort()).toEqual([201, 400]);
      expect(
        responses.find((r) => r.statusCode === 400).json().error_code,
      ).toBe("CannotLeaveAsLastOwner");
      expect(await members(MemberRole.OWNER)).toHaveLength(1);
      expect(await leftEntries()).toBe(1);
    });
  });

  describe("PATCH /users/:userId/update_default_org", () => {
    function setDefault(
      by: TestUser,
      userId: string,
      orgId: string,
    ): Promise<any> {
      return testHelper.makeAuthenticatedRequest(
        "PATCH",
        `/users/${userId}/update_default_org`,
        by.accessToken,
        { default_org: orgId },
      );
    }

    async function defaultOrgOf(user: TestUser): Promise<string | null> {
      const [row] = await testHelper
        .getDataSource()
        .query(`SELECT default_org FROM "user" WHERE id = $1`, [user.user.id]);
      return row.default_org;
    }

    it("refuses to change another user's default organization", async () => {
      await setDefault(outsider, outsider.user.id, outsider.organization.id);

      const response = await setDefault(
        owner,
        outsider.user.id,
        owner.organization.id,
      );

      expect(response.statusCode).toBe(403);
      expect(response.json().error_code).toBe("NotAuthorized");
      expect(await defaultOrgOf(outsider)).toBe(outsider.organization.id);
    });

    it("refuses another member of the same organization", async () => {
      const member = await addMember("member@rules.com", MemberRole.USER);

      const response = await setDefault(
        owner,
        member.user.id,
        owner.organization.id,
      );

      expect(response.statusCode).toBe(403);
      expect(await defaultOrgOf(member)).toBeNull();
    });

    it("lets a user pick any organization they belong to", async () => {
      // Created by someone else, where the user is a plain member.
      const member = await addMember("member@rules.com", MemberRole.USER);

      const response = await setDefault(
        member,
        member.user.id,
        owner.organization.id,
      );

      expect(response.statusCode).toBe(200);
      expect(await defaultOrgOf(member)).toBe(owner.organization.id);
    });
  });
});
