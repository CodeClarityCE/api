import { JwtService } from "@nestjs/jwt";
import { Test, type TestingModule } from "@nestjs/testing";
import * as bcrypt from "bcrypt";

import { EntityNotFound, NotAuthenticated } from "src/types/error.types";

import { UsersRepository } from "../shared/repositories";
import { SocialType } from "../users/user.types";
import type { User } from "../users/users.entity";
import { CannotPerformActionOnSocialAccount } from "../users/users.errors";
import { UsersService } from "../users/users.service";

import { RegistrationNotVerified, WrongCredentials } from "./auth.errors";
import { AuthService } from "./auth.service";
import { AuthenticatedUser, ROLE } from "./auth.types";
import { AuthRateLimits } from "./rate-limits/auth-rate-limits";
import { BoundedThrottlerStorage } from "./rate-limits/bounded-throttler.storage";
import { RefreshTokensService } from "./refresh-tokens.service";

// Mock the ms module before importing the service
jest.mock("ms", () => ({
  __esModule: true,
  default: (time: string) => {
    if (time === "15m") return 15 * 60 * 1000; // 15 minutes in ms
    if (time === "7d") return 7 * 24 * 60 * 60 * 1000; // 7 days in ms
    return 1000; // default 1 second
  },
}));

describe("AuthService", () => {
  let service: AuthService;
  let jwtService: JwtService;
  let usersService: UsersService;
  let usersRepository: UsersRepository;
  let refreshTokens: jest.Mocked<RefreshTokensService>;
  const refreshExpiry = new Date("2026-12-01T00:00:00Z");

  // Test data fixtures
  const mockUser = {
    id: "test-user-id",
    first_name: "Test",
    last_name: "User",
    handle: "testuser",
    email: "test@example.com",
    password: "hashedpassword",
    activated: true,
    setup_done: true,
    registration_verified: true,
    social: false,
    social_register_type: undefined,
    avatar_url: undefined,
    created_on: new Date(),
    oauth_integration: undefined,
    social_id: undefined,
    default_org: undefined,
    setup_temporary_conf: undefined,
  } as unknown as User;

  const mockSocialUser = {
    ...mockUser,
    social: true,
    social_register_type: SocialType.GITHUB,
    social_id: "github123",
  } as User;

  const mockAuthenticatedUser = new AuthenticatedUser(
    mockUser.id,
    [ROLE.USER],
    mockUser.activated,
  );

  beforeEach(async () => {
    const mockUsersService = {
      sendUserRegistrationVerificationEmail: jest.fn(),
    };

    const mockUsersRepository = {
      getUserByEmail: jest.fn(),
      getUserById: jest.fn(),
      save: jest.fn(),
    };

    const mockJwtService = {
      sign: jest.fn(),
      signAsync: jest.fn(),
      verify: jest.fn(),
    };

    const mockRefreshTokens = {
      issue: jest.fn().mockResolvedValue({
        userId: mockUser.id,
        familyId: "family",
        token: "opaque-refresh",
        expiresOn: refreshExpiry,
      }),
      rotate: jest.fn().mockResolvedValue({
        userId: mockUser.id,
        familyId: "family",
        token: "next-refresh",
        expiresOn: refreshExpiry,
      }),
      revokeFamily: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        {
          provide: AuthService,
          useFactory: (
            jwt: JwtService,
            users: UsersService,
            usersRepo: UsersRepository,
            tokens: RefreshTokensService,
            rateLimits: AuthRateLimits,
          ) => new AuthService(jwt, users, usersRepo, tokens, rateLimits),
          inject: [
            JwtService,
            UsersService,
            UsersRepository,
            RefreshTokensService,
            AuthRateLimits,
          ],
        },
        BoundedThrottlerStorage,
        AuthRateLimits,
        { provide: RefreshTokensService, useValue: mockRefreshTokens },
        {
          provide: JwtService,
          useValue: mockJwtService,
        },
        {
          provide: UsersService,
          useValue: mockUsersService,
        },
        {
          provide: UsersRepository,
          useValue: mockUsersRepository,
        },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
    jwtService = module.get<JwtService>(JwtService);
    usersService = module.get<UsersService>(UsersService);
    usersRepository = module.get<UsersRepository>(UsersRepository);
    refreshTokens = module.get(RefreshTokensService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe("authenticate", () => {
    it("should authenticate user with valid credentials", async () => {
      // Arrange
      const email = "test@example.com";
      const password = "password123";
      const hashedPassword = await bcrypt.hash(password, 10);
      const userWithHashedPassword = { ...mockUser, password: hashedPassword };

      jest
        .spyOn(usersRepository, "getUserByEmail")
        .mockResolvedValue(userWithHashedPassword);
      jest.spyOn(jwtService, "signAsync").mockResolvedValue("jwt-token");

      // Act
      const result = await service.authenticate(email, password);

      // Assert
      expect(result).toEqual({
        accessToken: "jwt-token",
        refreshToken: "opaque-refresh",
        accessExpiry: expect.any(Date),
        refreshExpiry,
      });
      expect(usersRepository.getUserByEmail).toHaveBeenCalledWith(email);
    });

    it("should throw WrongCredentials when user does not exist", async () => {
      // Arrange
      jest
        .spyOn(usersRepository, "getUserByEmail")
        .mockResolvedValue(null as any);

      // Act & Assert
      await expect(
        service.authenticate("nonexistent@example.com", "password"),
      ).rejects.toThrow(WrongCredentials);
    });

    it("should throw CannotPerformActionOnSocialAccount for social users", async () => {
      // Arrange
      jest
        .spyOn(usersRepository, "getUserByEmail")
        .mockResolvedValue(mockSocialUser);

      // Act & Assert
      await expect(
        service.authenticate("test@example.com", "password"),
      ).rejects.toThrow(CannotPerformActionOnSocialAccount);
    });

    it("should throw RegistrationNotVerified for unverified users", async () => {
      // Arrange
      const unverifiedUser = {
        ...mockUser,
        password: await bcrypt.hash("password", 10),
        registration_verified: false,
      };
      jest
        .spyOn(usersRepository, "getUserByEmail")
        .mockResolvedValue(unverifiedUser);
      jest
        .spyOn(usersService, "sendUserRegistrationVerificationEmail")
        .mockResolvedValue();

      // Act & Assert
      await expect(
        service.authenticate("test@example.com", "password"),
      ).rejects.toThrow(RegistrationNotVerified);

      expect(
        usersService.sendUserRegistrationVerificationEmail,
      ).toHaveBeenCalledWith("test@example.com");
    });

    it("should send no mail for a wrong password on an unverified account", async () => {
      jest.spyOn(usersRepository, "getUserByEmail").mockResolvedValue({
        ...mockUser,
        password: await bcrypt.hash("password", 10),
        registration_verified: false,
      });

      await expect(
        service.authenticate("test@example.com", "wrong"),
      ).rejects.toThrow(WrongCredentials);

      expect(
        usersService.sendUserRegistrationVerificationEmail,
      ).not.toHaveBeenCalled();
    });

    it("should throw WrongCredentials for invalid password", async () => {
      // Arrange
      const hashedPassword = await bcrypt.hash("correctpassword", 10);
      const userWithHashedPassword = { ...mockUser, password: hashedPassword };
      jest
        .spyOn(usersRepository, "getUserByEmail")
        .mockResolvedValue(userWithHashedPassword);

      // Act & Assert
      await expect(
        service.authenticate("test@example.com", "wrongpassword"),
      ).rejects.toThrow(WrongCredentials);
    });
  });

  describe("refresh", () => {
    it("returns a new access token and the rotated refresh token", async () => {
      jest.spyOn(usersRepository, "getUserById").mockResolvedValue(mockUser);
      jest.spyOn(jwtService, "signAsync").mockResolvedValue("new-jwt-token");

      const result = await service.refresh("old-refresh");

      expect(refreshTokens.rotate).toHaveBeenCalledWith("old-refresh");
      expect(result).toEqual({
        accessToken: "new-jwt-token",
        accessExpiry: expect.any(Date),
        refreshToken: "next-refresh",
        refreshExpiry,
      });
    });

    it.each([
      ["social", { ...mockUser, social: true }],
      ["unverified", { ...mockUser, registration_verified: false }],
    ])("revokes the family and refuses a %s user", async (_name, user) => {
      jest.spyOn(usersRepository, "getUserById").mockResolvedValue(user);

      await expect(service.refresh("old-refresh")).rejects.toThrow(
        NotAuthenticated,
      );
      expect(refreshTokens.revokeFamily).toHaveBeenCalledWith("family");
    });

    it("revokes the family and refuses a user who no longer exists", async () => {
      jest
        .spyOn(usersRepository, "getUserById")
        .mockRejectedValue(new EntityNotFound());

      await expect(service.refresh("old-refresh")).rejects.toThrow(
        NotAuthenticated,
      );
      expect(refreshTokens.revokeFamily).toHaveBeenCalledWith("family");
    });
  });

  describe("getAuthenticatedUser", () => {
    it("should return user for authenticated user", async () => {
      // Arrange
      jest.spyOn(usersRepository, "getUserById").mockResolvedValue(mockUser);

      // Act
      const result = await service.getAuthenticatedUser(mockAuthenticatedUser);

      // Assert
      expect(result).toEqual(mockUser);
      expect(usersRepository.getUserById).toHaveBeenCalledWith(
        mockAuthenticatedUser.userId,
        {
          default_org: true,
        },
      );
    });

    it("should throw EntityNotFound when user does not exist", async () => {
      // Arrange
      jest
        .spyOn(usersRepository, "getUserById")
        .mockRejectedValue(new EntityNotFound());

      // Act & Assert
      await expect(
        service.getAuthenticatedUser(mockAuthenticatedUser),
      ).rejects.toThrow(EntityNotFound);
    });
  });

  describe("hashPassword", () => {
    it("should hash password with bcrypt", async () => {
      // Arrange
      const password = "testpassword123";

      // Act
      const hashedPassword = await service.hashPassword(password);

      // Assert
      expect(hashedPassword).toBeDefined();
      expect(hashedPassword).not.toBe(password);
      expect(typeof hashedPassword).toBe("string");

      // Verify the hash can be validated
      const isValid = await bcrypt.compare(password, hashedPassword);
      expect(isValid).toBe(true);
    });

    it("should generate different hashes for same password", async () => {
      // Arrange
      const password = "testpassword123";

      // Act
      const hash1 = await service.hashPassword(password);
      const hash2 = await service.hashPassword(password);

      // Assert
      expect(hash1).not.toBe(hash2);
      expect(await bcrypt.compare(password, hash1)).toBe(true);
      expect(await bcrypt.compare(password, hash2)).toBe(true);
    });
  });

  describe("validateCredentials", () => {
    it("should return true for valid credentials", async () => {
      // Arrange
      const email = "test@example.com";
      const password = "password123";
      const hashedPassword = await bcrypt.hash(password, 10);
      const userWithHashedPassword = { ...mockUser, password: hashedPassword };

      jest
        .spyOn(usersRepository, "getUserByEmail")
        .mockResolvedValue(userWithHashedPassword);

      // Act
      const [isValid, user] = await service.validateCredentials(
        email,
        password,
      );

      // Assert
      expect(isValid).toBe(true);
      expect(user).toEqual(userWithHashedPassword);
    });

    it("should return false for invalid password", async () => {
      // Arrange
      const email = "test@example.com";
      const password = "wrongpassword";
      const hashedPassword = await bcrypt.hash("correctpassword", 10);
      const userWithHashedPassword = { ...mockUser, password: hashedPassword };

      jest
        .spyOn(usersRepository, "getUserByEmail")
        .mockResolvedValue(userWithHashedPassword);

      // Act
      const [isValid, user] = await service.validateCredentials(
        email,
        password,
      );

      // Assert
      expect(isValid).toBe(false);
      expect(user).toBeUndefined();
    });

    it("should return false for non-existent user", async () => {
      // Arrange
      jest
        .spyOn(usersRepository, "getUserByEmail")
        .mockResolvedValue(null as any);

      // Act
      const [isValid, user] = await service.validateCredentials(
        "nonexistent@example.com",
        "password",
      );

      // Assert
      expect(isValid).toBe(false);
      expect(user).toBeUndefined();
    });
  });

  describe("edge cases and security", () => {
    it("should handle empty email gracefully", async () => {
      // Arrange
      jest
        .spyOn(usersRepository, "getUserByEmail")
        .mockResolvedValue(null as any);

      // Act & Assert
      await expect(service.authenticate("", "password")).rejects.toThrow(
        WrongCredentials,
      );
    });

    it("should handle empty password gracefully", async () => {
      // Arrange
      jest.spyOn(usersRepository, "getUserByEmail").mockResolvedValue(mockUser);

      // Act & Assert
      await expect(
        service.authenticate("test@example.com", ""),
      ).rejects.toThrow(WrongCredentials);
    });

    it("should handle null values gracefully", async () => {
      // Arrange
      jest
        .spyOn(usersRepository, "getUserByEmail")
        .mockResolvedValue(null as any);

      // Act & Assert
      await expect(
        service.authenticate(null as any, null as any),
      ).rejects.toThrow(WrongCredentials);
    });

    it("should handle very long passwords", async () => {
      // Arrange
      const longPassword = "a".repeat(1000);
      const hashedPassword = await bcrypt.hash(longPassword, 10);
      const userWithHashedPassword = { ...mockUser, password: hashedPassword };

      jest
        .spyOn(usersRepository, "getUserByEmail")
        .mockResolvedValue(userWithHashedPassword);
      jest.spyOn(jwtService, "signAsync").mockResolvedValue("jwt-token");

      // Act
      const result = await service.authenticate(
        "test@example.com",
        longPassword,
      );

      // Assert
      expect(result).toBeDefined();
      expect(result.accessToken).toBe("jwt-token");
    });
  });
});
