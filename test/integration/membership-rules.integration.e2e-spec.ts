import { MemberRole } from "../../src/base_modules/organizations/memberships/orgMembership.types";
import { Organization } from "../../src/base_modules/organizations/organization.entity";
import { OrganizationTeardown } from "../../src/base_modules/organizations/organization-teardown";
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

  // Waits until a database session of this run waits for a lock, for at most 5 seconds.
  async function waitForBlocked(): Promise<void> {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const [row] = await testHelper
        .getDataSource()
        .query(
          `SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`,
        );
      if (row.n > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  // Holds the first leave between its owner check and the removal, until `release` ends.
  function holdFirstLeave(release: () => Promise<void>): Promise<void> {
    const memberships = testHelper.getApp().get(MembershipsRepository);
    const getOwnerIds = memberships.getOwnerIds.bind(memberships);
    return new Promise((reached) => {
      jest
        .spyOn(memberships, "getOwnerIds")
        .mockImplementationOnce(async (...args) => {
          const ids = await getOwnerIds(...args);
          reached();
          await release();
          return ids;
        });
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

    // Emails of the organization's members.
    async function members(): Promise<string[]> {
      const rows: { email: string }[] = await testHelper.getDataSource().query(
        `SELECT u.email FROM organization_memberships m JOIN "user" u ON u.id = m."userId"
         WHERE m."organizationId" = $1 ORDER BY u.email`,
        [owner.organization.id],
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

    describe("in a personal organization", () => {
      beforeEach(async () => {
        await testHelper
          .getDataSource()
          .getRepository(Organization)
          .update({ id: owner.organization.id }, { personal: true });
      });

      it("refuses its owner", async () => {
        const response = await leave(owner);

        expect(response.statusCode).toBe(400);
        expect(response.json().error_code).toBe("PersonalOrgCannotBeModified");
        expect(await members()).toEqual(["owner@rules.com"]);
        expect(await leftEntries()).toBe(0);
      });

      it.each([MemberRole.ADMIN, MemberRole.USER])(
        "lets a guest with role %s leave",
        async (role) => {
          const guest = await addMember("guest@rules.com", role);

          const response = await leave(guest);

          expect(response.statusCode).toBe(201);
          expect(await members()).toEqual(["owner@rules.com"]);
          expect(await leftEntries()).toBe(1);
        },
      );
    });

    it("keeps one owner when the last two leave at the same time", async () => {
      const second = await addMember("second@rules.com", MemberRole.OWNER);
      const held = holdFirstLeave(waitForBlocked);

      const first = leave(owner);
      await held;
      const responses = await Promise.all([first, leave(second)]);

      expect(responses.map((r) => r.statusCode)).toEqual([201, 400]);
      expect(responses[1].json().error_code).toBe("CannotLeaveAsLastOwner");
      expect(await members()).toEqual(["second@rules.com"]);
      expect(await leftEntries()).toBe(1);
    });

    it("accepts only one of two simultaneous requests from a member", async () => {
      const member = await addMember("member@rules.com", MemberRole.USER);
      const held = holdFirstLeave(waitForBlocked);

      const first = leave(member);
      await held;
      const responses = await Promise.all([first, leave(member)]);

      expect(responses.map((r) => r.statusCode)).toEqual([201, 403]);
      expect(responses[1].json().error_code).toBe("NotAuthorized");
      expect(await members()).toEqual(["owner@rules.com"]);
      expect(await leftEntries()).toBe(1);
    });

    describe("while the organization is being deleted", () => {
      function deleteOrg(): Promise<any> {
        return testHelper.makeAuthenticatedRequest(
          "DELETE",
          `/org/${owner.organization.id}`,
          owner.accessToken,
        );
      }

      it("completes both when the leave comes first", async () => {
        const member = await addMember("member@rules.com", MemberRole.USER);
        const held = holdFirstLeave(waitForBlocked);

        const leaving = leave(member);
        await held;
        const [left, deleted] = await Promise.all([leaving, deleteOrg()]);

        expect([left.statusCode, deleted.statusCode]).toEqual([201, 200]);
        expect(await members()).toEqual([]);
      });

      it("answers EntityNotFound when the delete comes first", async () => {
        const member = await addMember("member@rules.com", MemberRole.USER);
        const teardown = testHelper.getApp().get(OrganizationTeardown);
        const deleteContents = teardown.deleteContents.bind(teardown);
        const held = new Promise<void>((reached) => {
          jest
            .spyOn(teardown, "deleteContents")
            .mockImplementationOnce(async (...args) => {
              reached();
              await waitForBlocked();
              return deleteContents(...args);
            });
        });

        const deleting = deleteOrg();
        await held;
        const [deleted, left] = await Promise.all([deleting, leave(member)]);

        expect([deleted.statusCode, left.statusCode]).toEqual([200, 404]);
        expect(left.json().error_code).toBe("EntityNotFound");
        expect(await members()).toEqual([]);
      });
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
