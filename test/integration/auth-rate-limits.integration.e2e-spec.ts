import { EmailService } from "../../src/base_modules/email/email.service";
import { User } from "../../src/base_modules/users/users.entity";
import { testHelper } from "../utils/integration-test-helper";

const PASSWORD = "TestPassword123!";
const OWNER = "owner@example.com";

// An address from a documentation range, different for each n.
const ip = (n: number): string => `198.51.100.${n}`;

describe("Rate limits on the public auth and mail routes (e2e)", () => {
  let confirmationMails: string[];
  let resetMails: string[];

  beforeAll(async () => {
    await testHelper.setupTestApp();
  });

  afterAll(async () => {
    await testHelper.teardownTestApp();
  });

  beforeEach(async () => {
    await testHelper.cleanDatabase();
    confirmationMails = [];
    resetMails = [];
    const emailService = testHelper.getApp().get(EmailService);
    jest
      .spyOn(emailService, "sendRegistrationConfirmation")
      .mockImplementation(async ({ email }) => {
        confirmationMails.push(email);
      });
    jest
      .spyOn(emailService, "sendPasswordReset")
      .mockImplementation(async ({ email }) => {
        resetMails.push(email);
      });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // Posts as the proxy does for a client: X-Forwarded-For holds the client's address.
  function post(
    url: string,
    body: unknown,
    forwardedFor: string,
  ): Promise<any> {
    return testHelper.makeRequest("POST", url, body, {
      "x-forwarded-for": forwardedFor,
    });
  }

  const signIn = (
    email: string,
    forwardedFor: string,
    password = "Wrong-Password-1",
  ): Promise<any> =>
    post("/auth/authenticate", { email, password }, forwardedFor);

  const requestReset = (email: string, forwardedFor: string): Promise<any> =>
    post("/auth/request_password_reset", { email }, forwardedFor);

  const resendVerification = (
    email: string,
    forwardedFor: string,
  ): Promise<any> => post(`/users/${email}`, { email }, forwardedFor);

  const register = (n: number, forwardedFor: string): Promise<any> =>
    post(
      "/auth/register",
      {
        first_name: "Jane",
        last_name: "Roe",
        email: `jane${n}@example.com`,
        handle: `janeroe${n}`,
        password: PASSWORD,
        password_confirmation: PASSWORD,
      },
      forwardedFor,
    );

  // Sends count requests and expects none of them to be limited.
  async function allowed(
    count: number,
    send: (n: number) => Promise<any>,
  ): Promise<void> {
    for (let n = 0; n < count; n++) {
      expect((await send(n)).statusCode).not.toBe(429);
    }
  }

  function expectLimited(response: any, windowSeconds: number): void {
    expect(response.statusCode).toBe(429);
    expect(response.json()).toEqual({
      status_code: 429,
      status: "failure",
      error_code: "TooManyRequests",
      error_message: "ThrottlerException: Too Many Requests",
    });
    const retryAfter = Number(response.headers["retry-after"]);
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(windowSeconds);
  }

  function passTime(seconds: number): void {
    const later = Date.now() + seconds * 1000;
    jest.spyOn(Date, "now").mockReturnValue(later);
  }

  async function saveUnverified(email: string): Promise<void> {
    const { user } = await testHelper.createTestUser({ email });
    await testHelper
      .getDataSource()
      .getRepository(User)
      .update(user.id, { registration_verified: false });
  }

  describe("POST /auth/authenticate", () => {
    it("limits each client IP to 20 sign-ins a minute, whatever the accounts", async () => {
      await allowed(20, (n) => signIn(`nobody${n}@example.com`, ip(1)));

      expectLimited(await signIn("nobody@example.com", ip(1)), 60);
      expect((await signIn("nobody@example.com", ip(2))).statusCode).toBe(400);
    });

    it("limits each account to 30 sign-ins a minute, whatever the client IPs", async () => {
      await allowed(30, (n) => signIn(OWNER, ip(n)));

      expectLimited(await signIn(OWNER, ip(100)), 60);
      expect((await signIn("other@example.com", ip(100))).statusCode).toBe(400);
    });

    it("counts case and space variants of an email as one account", async () => {
      const variants = [
        "Owner@Example.com",
        " owner@example.com ",
        "OWNER@example.com",
      ];
      await allowed(30, (n) => signIn(variants[n % 3]!, ip(n)));

      expectLimited(await signIn(OWNER, ip(100)), 60);
    });

    it("answers the same at the limit whether or not the account exists", async () => {
      await testHelper.createTestUser({ email: OWNER, password: PASSWORD });

      await allowed(30, (n) => signIn(OWNER, ip(n)));
      await allowed(30, (n) => signIn("nobody@example.com", ip(n + 30)));

      const known = await signIn(OWNER, ip(100));
      const unknown = await signIn("nobody@example.com", ip(101));
      expectLimited(known, 60);
      expectLimited(unknown, 60);
      expect(known.payload).toBe(unknown.payload);
      const names = (response: any): string[] =>
        Object.keys(response.headers).sort();
      expect(names(known)).toEqual(names(unknown));
    });

    it("lets the account sign in again a minute later, even if tries went on", async () => {
      await testHelper.createTestUser({ email: OWNER, password: PASSWORD });
      await allowed(30, (n) => signIn(OWNER, ip(n)));
      for (let n = 0; n < 10; n++) await signIn(OWNER, ip(100 + n));

      passTime(61);

      const response = await signIn(OWNER, ip(120), PASSWORD);
      expect(response.statusCode).toBe(201);
    });

    it("never lets one client use up an account's sign-ins", async () => {
      await testHelper.createTestUser({ email: OWNER, password: PASSWORD });
      for (let n = 0; n < 60; n++) await signIn(OWNER, ip(1));

      const response = await signIn(OWNER, ip(2), PASSWORD);
      expect(response.statusCode).toBe(201);
    });

    it("lets the owner in from a client they signed in from before, during an attack", async () => {
      await testHelper.createTestUser({ email: OWNER, password: PASSWORD });
      expect((await signIn(OWNER, ip(200), PASSWORD)).statusCode).toBe(201);
      for (let n = 0; n < 40; n++) await signIn(OWNER, ip(n));
      expectLimited(await signIn(OWNER, ip(100)), 60);

      const response = await signIn(OWNER, ip(200), PASSWORD);

      expect(response.statusCode).toBe(201);
    });

    it("answers a wrong password on an unverified account like any other, and sends no mail", async () => {
      await saveUnverified(OWNER);

      for (let n = 0; n < 12; n++) {
        const response = await signIn(OWNER, ip(1));
        expect(response.statusCode).toBe(400);
        expect(response.json().error_code).toBe("WrongCredentials");
      }

      expect(confirmationMails).toHaveLength(0);
      expect((await resendVerification(OWNER, ip(2))).statusCode).toBe(201);
      expect(confirmationMails).toHaveLength(1);
    });

    // Anyone can register someone else's address, so they know the password of that account.
    it("sends at most 10 verification mails in 15 minutes for right passwords on an unverified account", async () => {
      await saveUnverified(OWNER);

      for (let n = 0; n < 12; n++) {
        const response = await signIn(OWNER, ip(1), PASSWORD);
        expect(response.json().error_code).toBe("RegistrationNotVerified");
      }

      expect(confirmationMails).toHaveLength(10);
      expectLimited(await resendVerification(OWNER, ip(100)), 15 * 60);
    });
  });

  describe("POST /auth/register", () => {
    it("limits each client IP to 10 registrations in 15 minutes", async () => {
      await allowed(10, (n) => register(n, ip(1)));

      expectLimited(await register(10, ip(1)), 15 * 60);
      expect((await register(10, ip(2))).statusCode).toBe(201);
    });
  });

  describe.each([
    {
      route: "POST /auth/request_password_reset",
      send: requestReset,
      prepare: async () => {
        await testHelper.createTestUser({ email: OWNER });
      },
      mails: () => resetMails,
    },
    {
      route: "POST /users/:email",
      send: resendVerification,
      prepare: () => saveUnverified(OWNER),
      mails: () => confirmationMails,
    },
  ])("$route", ({ send, prepare, mails }) => {
    it("limits each client IP to 5 requests in 15 minutes", async () => {
      await allowed(5, (n) => send(`nobody${n}@example.com`, ip(1)));

      expectLimited(await send("nobody@example.com", ip(1)), 15 * 60);
      expect((await send("nobody@example.com", ip(2))).statusCode).not.toBe(
        429,
      );
    });

    it("limits each address to 10 requests in 15 minutes", async () => {
      await prepare();
      await allowed(10, (n) => send(OWNER, ip(n)));

      expectLimited(await send(" Owner@Example.com", ip(100)), 15 * 60);
      expect(mails()).toHaveLength(10);
    });
  });

  describe.each([
    { url: "/auth/authenticate", limit: 20 },
    { url: "/auth/register", limit: 10 },
    { url: "/auth/request_password_reset", limit: 5 },
    { url: `/users/${OWNER}`, limit: 5 },
  ])("POST $url from another site's page", ({ url, limit }) => {
    it.each([
      ["without a body", undefined],
      ["with a body", { email: OWNER, password: PASSWORD }],
    ])("is refused and not counted, %s", async (_name, body) => {
      for (let n = 0; n < limit; n++) {
        const response = await testHelper.makeRequest("POST", url, body, {
          "x-forwarded-for": ip(1),
          "sec-fetch-site": "cross-site",
        });
        expect(response.statusCode).toBe(403);
        expect(response.json().error_code).toBe("CrossSiteRequestRefused");
      }

      // Sent without browser headers, as scripts do.
      await allowed(limit, (n) =>
        post(url, { email: `nobody${n}@example.com` }, ip(1)),
      );
      expectLimited(await post(url, { email: OWNER }, ip(1)), 15 * 60);
    });
  });

  describe("the client IP", () => {
    it("ignores what a client puts in X-Forwarded-For before the proxy's entry", async () => {
      await allowed(20, (n) =>
        signIn(`nobody${n}@example.com`, `${ip(100 + n)}, ${ip(1)}`),
      );

      expectLimited(
        await signIn("nobody@example.com", `${ip(200)}, ${ip(1)}`),
        60,
      );
    });

    it("ignores X-Forwarded-For from a peer outside the private network", async () => {
      const send = (n: number): Promise<any> =>
        testHelper.getApp().inject({
          method: "POST",
          url: "/auth/authenticate",
          remoteAddress: "203.0.113.9",
          headers: { "x-forwarded-for": ip(n) },
          payload: { email: `nobody${n}@example.com`, password: "wrong" },
        });
      await allowed(20, send);

      expectLimited(await send(21), 60);
    });

    it("counts an IPv6 /56 as one client", async () => {
      await allowed(20, (n) =>
        signIn(
          `nobody${n}@example.com`,
          `2001:db8:0:1${n.toString(16).padStart(2, "0")}::1`,
        ),
      );

      expectLimited(
        await signIn("nobody@example.com", "2001:db8:0:1ff::1"),
        60,
      );
      expect(
        (await signIn("nobody@example.com", "2001:db8:0:200::1")).statusCode,
      ).toBe(400);
    });
  });

  it("keeps the limits of the auth routes and of POST /logs apart", async () => {
    const { accessToken } = await testHelper.createTestUser({ email: OWNER });
    const report = (): Promise<any> =>
      testHelper.makeAuthenticatedRequest("POST", "/logs", accessToken, {
        level: "warn",
        msg: "again",
      });

    await allowed(20, () => signIn("nobody@example.com", "127.0.0.1"));
    expectLimited(await signIn("nobody@example.com", "127.0.0.1"), 60);

    await allowed(30, report);
    expect((await report()).statusCode).toBe(429);
    expect((await signIn(OWNER, ip(1), PASSWORD)).statusCode).toBe(201);
  });
});
