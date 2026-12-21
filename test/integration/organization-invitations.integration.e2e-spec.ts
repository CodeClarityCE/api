import { Email } from "../../src/base_modules/email/email.entity";
import { EmailService } from "../../src/base_modules/email/email.service";
import { Invitation } from "../../src/base_modules/organizations/invitations/invitation.entity";
import { INVITATION_LIFETIME_MS } from "../../src/base_modules/organizations/invitations/invitation.lifetime";
import { MemberRole } from "../../src/base_modules/organizations/memberships/orgMembership.types";
import { testHelper, type TestUser } from "../utils/integration-test-helper";

describe("Organization invitations (e2e)", () => {
  let owner: TestUser;
  let invitee: TestUser;
  let outsider: TestUser;
  let member: TestUser;
  let sentInvites: { inviteToken: string; userEmailDigest: string }[];

  beforeAll(async () => {
    await testHelper.setupTestApp();
  });

  afterAll(async () => {
    await testHelper.teardownTestApp();
  });

  beforeEach(async () => {
    await testHelper.cleanDatabase();
    owner = await testHelper.createTestUser({
      email: "owner@invites.com",
      orgName: "Inviting Org",
      role: MemberRole.OWNER,
    });
    member = await testHelper.createTestUser({
      email: "member@invites.com",
      organization: owner.organization,
      role: MemberRole.USER,
    });
    invitee = await testHelper.createTestUser({
      email: "invitee@invites.com",
      orgName: "Invitee Org",
    });
    outsider = await testHelper.createTestUser({
      email: "outsider@invites.com",
      orgName: "Outsider Org",
    });
    // Capture invite emails instead of sending them; they carry the join link.
    sentInvites = [];
    jest
      .spyOn(testHelper.getApp().get(EmailService), "sendOrganizationInvite")
      .mockImplementation(async (invite) => {
        sentInvites.push(invite);
      });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // Owner invites the invitee as an admin and returns the emailed link values.
  async function invite(): Promise<{ token: string; digest: string }> {
    const response = await testHelper.makeAuthenticatedRequest(
      "POST",
      `/org/${owner.organization.id}/create_invite`,
      owner.accessToken,
      { user_email: "invitee@invites.com", role: MemberRole.ADMIN },
    );
    expect(response.statusCode).toBe(201);
    const [sent] = sentInvites;
    return { token: sent!.inviteToken, digest: sent!.userEmailDigest };
  }

  function inviteeInfo(
    user: TestUser,
    token: string,
    digest: string,
    orgId: string = owner.organization.id,
  ): Promise<any> {
    const query = new URLSearchParams({ token, user_email_hash: digest });
    return testHelper.makeAuthenticatedRequest(
      "GET",
      `/org/${orgId}/org_info_invitee?${query.toString()}`,
      user.accessToken,
    );
  }

  // Raw SQL, since the entities type these columns as never null.
  async function clearNullableColumns(token: string): Promise<void> {
    const db = testHelper.getDataSource();
    await db.query(
      "UPDATE invitation SET created_on = NULL WHERE token_digest = $1",
      [token],
    );
    await db.query("UPDATE email SET ttl = NULL WHERE token_digest = $1", [
      token,
    ]);
  }

  function invitationRow(token: string): Promise<Invitation | null> {
    return testHelper
      .getDataSource()
      .getRepository(Invitation)
      .findOneBy({ token_digest: token });
  }

  function emailRow(token: string): Promise<Email | null> {
    return testHelper
      .getDataSource()
      .getRepository(Email)
      .findOneBy({ token_digest: token });
  }

  describe("GET /org/:id/org_info_invitee", () => {
    it("shows the invitee the organization they are invited to", async () => {
      const { token, digest } = await invite();
      const invitation = await testHelper
        .getDataSource()
        .getRepository(Invitation)
        .findOneByOrFail({ token_digest: token });

      const response = await inviteeInfo(invitee, token, digest);

      expect(response.statusCode).toBe(200);
      expect(response.json().data).toEqual(
        expect.objectContaining({
          name: "Inviting Org",
          role: MemberRole.ADMIN,
          number_of_members: 2,
          invite_created_on: invitation.created_on.toISOString(),
        }),
      );
    });

    it("answers EntityNotFound for a wrong token", async () => {
      const { digest } = await invite();

      const response = await inviteeInfo(invitee, "not-the-token", digest);

      expect(response.statusCode).toBe(404);
      expect(response.json().error_code).toBe("EntityNotFound");
    });

    it("answers EntityNotFound for a wrong email digest", async () => {
      const { token } = await invite();

      const response = await inviteeInfo(invitee, token, "not-the-digest");

      expect(response.statusCode).toBe(404);
      expect(response.json().error_code).toBe("EntityNotFound");
    });

    it("answers NotAuthorized to a user who is not the invitee", async () => {
      const { token, digest } = await invite();

      const response = await inviteeInfo(outsider, token, digest);

      expect(response.statusCode).toBe(403);
      expect(response.json().error_code).toBe("NotAuthorized");
    });

    it("answers InvitationInvalidOrExpired once the invitation has expired", async () => {
      const { token, digest } = await invite();
      await testHelper
        .getDataSource()
        .getRepository(Invitation)
        .update({ token_digest: token }, { ttl: new Date(Date.now() - 1000) });

      const response = await inviteeInfo(invitee, token, digest);

      expect(response.statusCode).toBe(400);
      expect(response.json().error_code).toBe("InvitationInvalidOrExpired");
    });

    it("answers EntityNotFound for a link naming another organization", async () => {
      const { token, digest } = await invite();

      const response = await inviteeInfo(
        invitee,
        token,
        digest,
        invitee.organization.id,
      );

      expect(response.statusCode).toBe(404);
      expect(response.json().error_code).toBe("EntityNotFound");
    });

    it.each(["token", "user_email_hash"])(
      "answers ValidationFailed without %s",
      async (missing) => {
        const { token, digest } = await invite();
        const query = new URLSearchParams({ token, user_email_hash: digest });
        query.delete(missing);

        const response = await testHelper.makeAuthenticatedRequest(
          "GET",
          `/org/${owner.organization.id}/org_info_invitee?${query.toString()}`,
          invitee.accessToken,
        );

        expect(response.statusCode).toBe(400);
        expect(response.json().error_code).toBe("ValidationFailed");
      },
    );
  });

  describe("removing an invitation", () => {
    it("revoking deletes the row even when created_on and ttl are null", async () => {
      const { token } = await invite();
      const { id } = (await invitationRow(token))!;
      await testHelper
        .getDataSource()
        .query(
          "UPDATE invitation SET created_on = NULL, ttl = NULL WHERE id = $1",
          [id],
        );

      const response = await testHelper.makeAuthenticatedRequest(
        "DELETE",
        `/org/${owner.organization.id}/invitations/${id}`,
        owner.accessToken,
      );

      expect(response.statusCode).toBe(200);
      expect(await invitationRow(token)).toBeNull();
    });

    it("joining deletes the invitation and its email even when their nullable dates are null", async () => {
      const { token, digest } = await invite();
      await clearNullableColumns(token);

      const response = await testHelper.makeAuthenticatedRequest(
        "POST",
        `/org/${owner.organization.id}/join`,
        invitee.accessToken,
        { token, email_digest: digest },
      );

      expect(response.statusCode).toBe(201);
      expect(await invitationRow(token)).toBeNull();
      expect(await emailRow(token)).toBeNull();
    });
  });

  describe("in a personal organization", () => {
    async function makePersonal(): Promise<void> {
      await testHelper
        .getDataSource()
        .query("UPDATE organization SET personal = true WHERE id = $1", [
          owner.organization.id,
        ]);
    }

    it("refuses to invite anyone", async () => {
      await makePersonal();

      const response = await testHelper.makeAuthenticatedRequest(
        "POST",
        `/org/${owner.organization.id}/create_invite`,
        owner.accessToken,
        { user_email: "invitee@invites.com", role: MemberRole.ADMIN },
      );

      expect(response.statusCode).toBe(400);
      expect(response.json().error_code).toBe("PersonalOrgCannotBeModified");
      expect(sentInvites).toEqual([]);
      expect(
        await testHelper.getDataSource().getRepository(Invitation).count(),
      ).toBe(0);
    });

    it("refuses to accept an invitation sent before", async () => {
      const { token, digest } = await invite();
      await makePersonal();

      const response = await testHelper.makeAuthenticatedRequest(
        "POST",
        `/org/${owner.organization.id}/join`,
        invitee.accessToken,
        { token, email_digest: digest },
      );

      expect(response.statusCode).toBe(400);
      expect(response.json().error_code).toBe("PersonalOrgCannotBeModified");
      const joined = await testHelper
        .getDataSource()
        .query(
          `SELECT 1 FROM organization_memberships WHERE "organizationId" = $1 AND "userId" = $2`,
          [owner.organization.id, invitee.user.id],
        );
      expect(joined).toHaveLength(0);
    });
  });

  describe("GET /org/:id/invitations", () => {
    function list(user: TestUser): Promise<any> {
      return testHelper.makeAuthenticatedRequest(
        "GET",
        `/org/${owner.organization.id}/invitations?page=0&entries_per_page=100`,
        user.accessToken,
      );
    }

    it("lists the open invitation to the owner, with invitee and inviter", async () => {
      await invite();
      const response = await list(owner);
      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.total_entries).toBe(1);
      expect(body.total_pages).toBe(1);
      const [listed] = body.data;
      expect(listed).toMatchObject({
        user_email: "invitee@invites.com",
        role: MemberRole.ADMIN,
        organization_id: owner.organization.id,
        created_by: { id: owner.user.id, email: "owner@invites.com" },
      });
      expect(listed.id).toEqual(expect.any(String));
      expect(listed.ttl).toEqual(expect.any(String));
      expect(listed.token_digest).toBeUndefined();
      expect(listed.created_by.password).toBeUndefined();
    });

    it("answers 403 to a plain member and to an outsider", async () => {
      await invite();
      expect((await list(member)).statusCode).toBe(403);
      expect((await list(outsider)).statusCode).toBe(403);
    });
  });

  describe("POST /org/:id/invitations/:invitation_id/resend", () => {
    const THREE_DAYS = 3 * 24 * 60 * 60 * 1000;

    async function invitationId(token: string): Promise<string> {
      return (await invitationRow(token))!.id;
    }

    function resend(
      user: TestUser,
      id: string,
      orgId: string = owner.organization.id,
    ): Promise<any> {
      return testHelper.makeAuthenticatedRequest(
        "POST",
        `/org/${orgId}/invitations/${id}/resend`,
        user.accessToken,
      );
    }

    function join(token: string, digest: string): Promise<any> {
      return testHelper.makeAuthenticatedRequest(
        "POST",
        `/org/${owner.organization.id}/join`,
        invitee.accessToken,
        { token, email_digest: digest },
      );
    }

    function expectAboutThreeDaysAhead(ttl: Date): void {
      expect(Math.abs(ttl.getTime() - (Date.now() + THREE_DAYS))).toBeLessThan(
        60_000,
      );
    }

    it("a new invitation and its email last three days", async () => {
      const { token } = await invite();

      expect(INVITATION_LIFETIME_MS).toBe(THREE_DAYS);
      expectAboutThreeDaysAhead((await invitationRow(token))!.ttl);
      expectAboutThreeDaysAhead((await emailRow(token))!.ttl);
    });

    it("sends one new email with a new link and moves the expiry three days ahead", async () => {
      const { token, digest } = await invite();
      const id = await invitationId(token);
      await testHelper
        .getDataSource()
        .getRepository(Invitation)
        .update({ id }, { ttl: new Date(Date.now() + 1000) });

      const response = await resend(owner, id);

      expect(response.statusCode).toBe(201);
      expect(sentInvites).toHaveLength(2);
      const sent = sentInvites[1]!;
      expect(sent.inviteToken).not.toBe(token);
      expect(sent.userEmailDigest).toBe(digest);
      const invitation = await testHelper
        .getDataSource()
        .getRepository(Invitation)
        .findOneByOrFail({ id });
      expect(invitation.token_digest).toBe(sent.inviteToken);
      expectAboutThreeDaysAhead(invitation.ttl);
      expect(await emailRow(sent.inviteToken)).not.toBeNull();
      expect(await emailRow(token)).toBeNull();
    });

    it("the old link stops working and the new one joins", async () => {
      const { token, digest } = await invite();

      await resend(owner, await invitationId(token));

      expect((await join(token, digest)).statusCode).toBe(404);
      const fresh = await join(sentInvites[1]!.inviteToken, digest);
      expect(fresh.statusCode).toBe(201);
    });

    it("renews an expired invitation", async () => {
      const { token, digest } = await invite();
      const id = await invitationId(token);
      await testHelper
        .getDataSource()
        .getRepository(Invitation)
        .update({ id }, { ttl: new Date(Date.now() - 1000) });

      const response = await resend(owner, id);

      expect(response.statusCode).toBe(201);
      const joined = await join(sentInvites[1]!.inviteToken, digest);
      expect(joined.statusCode).toBe(201);
    });

    it.each([
      ["an admin", MemberRole.ADMIN],
      ["a member", MemberRole.USER],
    ])("answers 403 to %s", async (_name, role) => {
      const { token } = await invite();
      const caller =
        role === MemberRole.USER
          ? member
          : await testHelper.createTestUser({
              email: "admin@invites.com",
              organization: owner.organization,
              role,
            });

      const response = await resend(caller, await invitationId(token));

      expect(response.statusCode).toBe(403);
      expect(sentInvites).toHaveLength(1);
      expect(await invitationRow(token)).not.toBeNull();
    });

    it("answers 404 for an invitation of another organization", async () => {
      const { token } = await invite();
      const otherOwner = await testHelper.createTestUser({
        email: "other-owner@invites.com",
        orgName: "Other Org",
        role: MemberRole.OWNER,
      });

      const response = await resend(
        otherOwner,
        await invitationId(token),
        otherOwner.organization.id,
      );

      expect(response.statusCode).toBe(404);
      expect(response.json().error_code).toBe("EntityNotFound");
      expect(await invitationRow(token)).not.toBeNull();
    });

    it("answers 404 for an unknown invitation", async () => {
      const response = await resend(
        owner,
        "00000000-0000-4000-8000-000000000000",
      );

      expect(response.statusCode).toBe(404);
      expect(response.json().error_code).toBe("EntityNotFound");
    });

    it("answers PersonalOrgCannotBeModified for a personal organization", async () => {
      const { token } = await invite();
      await testHelper
        .getDataSource()
        .query("UPDATE organization SET personal = true WHERE id = $1", [
          owner.organization.id,
        ]);

      const response = await resend(owner, await invitationId(token));

      expect(response.statusCode).toBe(400);
      expect(response.json().error_code).toBe("PersonalOrgCannotBeModified");
    });

    it("a failed send answers FailedToSendOrganizationInviteEmail and a retry works", async () => {
      const { token, digest } = await invite();
      const id = await invitationId(token);
      jest
        .spyOn(testHelper.getApp().get(EmailService), "sendOrganizationInvite")
        .mockImplementationOnce(async (sent) => {
          sentInvites.push(sent);
          throw new Error("SMTP down");
        });

      const failed = await resend(owner, id);

      expect(failed.statusCode).toBe(500);
      expect(failed.json().error_code).toBe(
        "FailedToSendOrganizationInviteEmail",
      );
      expect((await invitationRow(sentInvites[1]!.inviteToken))?.id).toBe(id);

      const retried = await resend(owner, id);

      expect(retried.statusCode).toBe(201);
      const joined = await join(sentInvites[2]!.inviteToken, digest);
      expect(joined.statusCode).toBe(201);
    });
  });
});
