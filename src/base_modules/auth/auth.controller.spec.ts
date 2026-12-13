import { Reflector } from "@nestjs/core";
import { JwtService } from "@nestjs/jwt";
import { Test, type TestingModule } from "@nestjs/testing";

import {
  CrossSiteRequestRefused,
  EmailAlreadyExists,
  NotAuthenticated,
} from "../../types/error.types";
import type {
  RegistrationConfirmationBody,
  UserCreateBody,
} from "../users/user.types";
import type { User } from "../users/users.entity";
import { UsersService } from "../users/users.service";

import { AuthController } from "./auth.controller";
import {
  AccountRegistrationVerificationTokenInvalidOrExpired,
  PasswordResetTokenInvalidOrExpired,
  PasswordsDoNotMatch,
  RegistrationNotVerified,
  WrongCredentials,
} from "./auth.errors";
import { AuthService } from "./auth.service";
import { AuthenticatedUser, ROLE, type SignInTokens } from "./auth.types";
import { CombinedAuthGuard } from "./guards/combined.guard";
import { AuthRateLimitsModule } from "./rate-limits/auth-rate-limits.module";

describe("AuthController", () => {
  let controller: AuthController;
  let authService: jest.Mocked<AuthService>;
  let usersService: jest.Mocked<UsersService>;

  const mockUser = {
    id: "test-user-id",
    first_name: "Test",
    last_name: "User",
    email: "test@example.com",
    password: "hashedpassword",
    activated: true,
    setup_done: true,
    registration_verified: true,
    social: false,
    created_on: new Date(),
    updated_on: new Date(),
  } as unknown as User;

  const mockAuthenticatedUser: AuthenticatedUser = new AuthenticatedUser(
    "test-user-id",
    [ROLE.USER],
    true,
  );

  const mockTokens: SignInTokens = {
    accessToken: "mock-access-token",
    accessExpiry: new Date("2026-11-27T10:15:00Z"),
    refreshToken: "mock-refresh-token",
    refreshExpiry: new Date("2026-12-04T10:00:00Z"),
  };

  // A reply that records the cookies it was asked to set.
  function fakeReply(): { header: jest.Mock; cookies: () => string[] } {
    const header = jest.fn();
    return {
      header,
      cookies: () =>
        header.mock.calls.flatMap(([, value]) => value as string[]),
    };
  }

  // A request as the app sends it, with the refresh cookie and the CSRF header.
  function appRequest(refreshToken?: string): any {
    return {
      headers: {
        "x-codeclarity-csrf": "1",
        ...(refreshToken && {
          cookie: `__Host-Http-cc_refresh=${refreshToken}`,
        }),
      },
    };
  }

  beforeEach(async () => {
    const mockAuthService = {
      authenticate: jest.fn(),
      getAuthenticatedUser: jest.fn(),
      refresh: jest.fn(),
      signOut: jest.fn(),
    };

    const mockUsersService = {
      register: jest.fn(),
      confirmRegistration: jest.fn(),
      requestPasswordReset: jest.fn(),
      resetPassword: jest.fn(),
    };

    const mockCombinedAuthGuard = {
      canActivate: jest.fn().mockReturnValue(true),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [AuthController],
      imports: [AuthRateLimitsModule],
      providers: [
        { provide: AuthService, useValue: mockAuthService },
        { provide: UsersService, useValue: mockUsersService },
        { provide: JwtService, useValue: { verifyAsync: jest.fn() } },
        { provide: Reflector, useValue: { getAllAndOverride: jest.fn() } },
      ],
    })
      .overrideGuard(CombinedAuthGuard)
      .useValue(mockCombinedAuthGuard)
      .compile();

    controller = module.get<AuthController>(AuthController);
    authService = module.get(AuthService);
    usersService = module.get(UsersService);
  });

  describe("registerAccount", () => {
    it("should register a new user successfully", async () => {
      const userCreateBody: UserCreateBody = {
        first_name: "Test",
        last_name: "User",
        email: "test@example.com",
        handle: "testuser",
        password: "password123",
        password_confirmation: "password123",
      };

      usersService.register.mockResolvedValue("new-user-id");

      const result = await controller.registerAccount(userCreateBody);

      expect(usersService.register).toHaveBeenCalledWith(userCreateBody);
      expect(result).toEqual({ id: "new-user-id" });
    });

    it("should throw PasswordsDoNotMatch when passwords do not match", async () => {
      const userCreateBody: UserCreateBody = {
        first_name: "Test",
        last_name: "User",
        email: "test@example.com",
        handle: "testuser",
        password: "password123",
        password_confirmation: "different123",
      };

      usersService.register.mockRejectedValue(new PasswordsDoNotMatch());

      await expect(controller.registerAccount(userCreateBody)).rejects.toThrow(
        PasswordsDoNotMatch,
      );
    });

    it("should throw EmailAlreadyExists when email is already taken", async () => {
      const userCreateBody: UserCreateBody = {
        first_name: "Test",
        last_name: "User",
        email: "existing@example.com",
        handle: "testuser",
        password: "password123",
        password_confirmation: "password123",
      };

      usersService.register.mockRejectedValue(new EmailAlreadyExists());

      await expect(controller.registerAccount(userCreateBody)).rejects.toThrow(
        EmailAlreadyExists,
      );
    });
  });

  describe("getAuthenticatedAccount", () => {
    it("should return authenticated user", async () => {
      authService.getAuthenticatedUser.mockResolvedValue(mockUser);

      const result = await controller.getAuthenticatedAccount(
        mockAuthenticatedUser,
      );

      expect(authService.getAuthenticatedUser).toHaveBeenCalledWith(
        mockAuthenticatedUser,
      );
      expect(result).toEqual({ data: mockUser });
    });
  });

  describe("authenticate", () => {
    it("should authenticate user with valid credentials", async () => {
      const authenticateBody = {
        email: "test@example.com",
        password: "password123",
      };

      authService.authenticate.mockResolvedValue(mockTokens);
      const reply = fakeReply();

      const result = await controller.authenticate(
        authenticateBody,
        appRequest(),
        reply as any,
      );

      expect(authService.authenticate).toHaveBeenCalledWith(
        authenticateBody.email,
        authenticateBody.password,
      );
      expect(result).toEqual({
        data: {
          token_expiry: mockTokens.accessExpiry,
          refresh_token_expiry: mockTokens.refreshExpiry,
        },
      });
      expect(reply.cookies()).toEqual([
        expect.stringMatching(/^__Host-Http-cc_access=mock-access-token; /),
        expect.stringMatching(/^__Host-Http-cc_refresh=mock-refresh-token; /),
      ]);
    });

    it("should throw WrongCredentials for invalid credentials", async () => {
      const authenticateBody = {
        email: "test@example.com",
        password: "wrongpassword",
      };

      authService.authenticate.mockRejectedValue(new WrongCredentials());

      await expect(
        controller.authenticate(
          authenticateBody,
          appRequest(),
          fakeReply() as any,
        ),
      ).rejects.toThrow(WrongCredentials);
    });

    it("should throw RegistrationNotVerified for unverified account", async () => {
      const authenticateBody = {
        email: "unverified@example.com",
        password: "password123",
      };

      authService.authenticate.mockRejectedValue(new RegistrationNotVerified());

      await expect(
        controller.authenticate(
          authenticateBody,
          appRequest(),
          fakeReply() as any,
        ),
      ).rejects.toThrow(RegistrationNotVerified);
    });
  });

  describe("confirmRegistration", () => {
    it("should confirm registration with valid token", async () => {
      const confirmationBody: RegistrationConfirmationBody = {
        token: "valid-token",
        user_id_hash: "user-hash",
      };

      usersService.confirmRegistration.mockResolvedValue(undefined);

      const result = await controller.confirmRegistration(confirmationBody);

      expect(usersService.confirmRegistration).toHaveBeenCalledWith(
        confirmationBody.token,
        confirmationBody.user_id_hash,
      );
      expect(result).toEqual({});
    });

    it("should throw error for invalid token", async () => {
      const confirmationBody: RegistrationConfirmationBody = {
        token: "invalid-token",
        user_id_hash: "user-hash",
      };

      usersService.confirmRegistration.mockRejectedValue(
        new AccountRegistrationVerificationTokenInvalidOrExpired(),
      );

      await expect(
        controller.confirmRegistration(confirmationBody),
      ).rejects.toThrow(AccountRegistrationVerificationTokenInvalidOrExpired);
    });
  });

  describe("requestPasswordReset", () => {
    it("should request password reset successfully", async () => {
      const resetRequestBody = { email: "test@example.com" };

      usersService.requestPasswordReset.mockResolvedValue(undefined);

      const result = await controller.requestPasswordReset(resetRequestBody);

      expect(usersService.requestPasswordReset).toHaveBeenCalledWith(
        resetRequestBody.email,
      );
      expect(result).toEqual({});
    });
  });

  describe("passwordReset", () => {
    it("should reset password with valid token", async () => {
      const resetBody = {
        token: "valid-token",
        user_id_hash: "user-hash",
        new_password: "newpassword123",
        new_password_confirmation: "newpassword123",
      };

      usersService.resetPassword.mockResolvedValue(undefined);

      const result = await controller.passwordReset(resetBody);

      expect(usersService.resetPassword).toHaveBeenCalledWith(
        resetBody.token,
        resetBody.user_id_hash,
        resetBody.new_password,
        resetBody.new_password_confirmation,
      );
      expect(result).toEqual({});
    });

    it("should throw error for mismatched passwords", async () => {
      const resetBody = {
        token: "valid-token",
        user_id_hash: "user-hash",
        new_password: "newpassword123",
        new_password_confirmation: "different123",
      };

      usersService.resetPassword.mockRejectedValue(new PasswordsDoNotMatch());

      await expect(controller.passwordReset(resetBody)).rejects.toThrow(
        PasswordsDoNotMatch,
      );
    });

    it("should throw error for invalid token", async () => {
      const resetBody = {
        token: "invalid-token",
        user_id_hash: "user-hash",
        new_password: "newpassword123",
        new_password_confirmation: "newpassword123",
      };

      usersService.resetPassword.mockRejectedValue(
        new PasswordResetTokenInvalidOrExpired(),
      );

      await expect(controller.passwordReset(resetBody)).rejects.toThrow(
        PasswordResetTokenInvalidOrExpired,
      );
    });
  });

  describe("refresh", () => {
    it("rotates the refresh cookie into new cookies", async () => {
      authService.refresh.mockResolvedValue(mockTokens);
      const reply = fakeReply();

      const result = await controller.refresh(appRequest("old"), reply as any);

      expect(authService.refresh).toHaveBeenCalledWith("old");
      expect(result).toEqual({
        data: {
          token_expiry: mockTokens.accessExpiry,
          refresh_token_expiry: mockTokens.refreshExpiry,
        },
      });
      expect(reply.cookies()).toHaveLength(2);
    });

    it("clears the cookies when the refresh is refused", async () => {
      authService.refresh.mockRejectedValue(new NotAuthenticated());
      const reply = fakeReply();

      await expect(
        controller.refresh(appRequest("spent"), reply as any),
      ).rejects.toThrow(NotAuthenticated);
      expect(reply.cookies()).toEqual([
        expect.stringMatching(/^__Host-Http-cc_access=; Max-Age=0;/),
        expect.stringMatching(/^__Host-Http-cc_refresh=; Max-Age=0;/),
      ]);
    });

    it("refuses a request without the CSRF header before spending the token", async () => {
      await expect(
        controller.refresh(
          { headers: { cookie: "__Host-Http-cc_refresh=old" } } as any,
          fakeReply() as any,
        ),
      ).rejects.toThrow(CrossSiteRequestRefused);
      expect(authService.refresh).not.toHaveBeenCalled();
    });
  });

  describe("signOut", () => {
    it("ends the sign-in of the refresh cookie and clears both cookies", async () => {
      const reply = fakeReply();

      const result = await controller.signOut(
        appRequest("current"),
        reply as any,
      );

      expect(authService.signOut).toHaveBeenCalledWith("current");
      expect(result).toEqual({});
      expect(reply.cookies()).toHaveLength(2);
    });
  });
});
