import { Injectable } from "@nestjs/common";
import { normalizeIp } from "@nestjs/throttler";
import { createHash } from "node:crypto";

import { BoundedThrottlerStorage, MAX_KEYS } from "./bounded-throttler.storage";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

interface Limit {
  limit: number;
  ttl: number;
}

/**
 * The limits of each kind of request. The account limit stays above the client IP limit,
 * so one client alone can never use up an account's requests.
 */
export const AUTH_RATE_LIMITS = {
  signIn: {
    ip: { limit: 20, ttl: MINUTE },
    account: { limit: 30, ttl: MINUTE },
  },
  registration: {
    ip: { limit: 10, ttl: 15 * MINUTE },
    account: undefined,
  },
  passwordResetMail: {
    ip: { limit: 5, ttl: 15 * MINUTE },
    account: { limit: 10, ttl: 15 * MINUTE },
  },
  verificationMail: {
    ip: { limit: 5, ttl: 15 * MINUTE },
    account: { limit: 10, ttl: 15 * MINUTE },
  },
} as const satisfies Record<string, { ip: Limit; account: Limit | undefined }>;

export type AuthRateLimitKind = keyof typeof AUTH_RATE_LIMITS;

// Home lines often get a whole /56, so its addresses count as one client.
const IPV6_PREFIX = 56;

// How long a client a user signed in from skips that account's limits.
const KNOWN_CLIENT_TTL = 30 * DAY;

/** The key an email counts under, the same for its case and space variants. */
export function accountKey(email: string): string {
  return email.replace(/\s+/g, "").toLowerCase();
}

/** The key a client counts under: its IPv4 address, or its IPv6 /56. */
export function clientIpKey(ip: string): string {
  return normalizeIp(ip, IPV6_PREFIX);
}

/** The storage key of one limit; hashed, so its size does not depend on the request. */
export function rateLimitKey(
  kind: AuthRateLimitKind,
  scope: string,
  tracker: string,
): string {
  return sha256(`${kind}:${scope}:${tracker}`);
}

/** What the auth rate limits remember besides the counts of the guarded routes. */
@Injectable()
export class AuthRateLimits {
  // Expiry of each account and client pair that signed in, oldest sign-in first.
  private readonly knownClients = new Map<string, number>();

  constructor(private readonly storage: BoundedThrottlerStorage) {}

  /** Records that a client signed in to the account. */
  rememberClient(email: string, ip: string): void {
    const key = clientKey(email, ip);
    this.knownClients.delete(key);
    this.knownClients.set(key, Date.now() + KNOWN_CLIENT_TTL);
    if (this.knownClients.size > MAX_KEYS) {
      this.knownClients.delete(this.knownClients.keys().next().value!);
    }
  }

  /** Whether the client signed in to the account in the last 30 days. */
  isKnownClient(email: string, ip: string): boolean {
    return (this.knownClients.get(clientKey(email, ip)) ?? 0) > Date.now();
  }

  /** Counts a verification mail to the address; false when it had its share already. */
  async allowVerificationMail(email: string): Promise<boolean> {
    const { limit, ttl } = AUTH_RATE_LIMITS.verificationMail.account;
    const { isBlocked } = await this.storage.increment(
      rateLimitKey("verificationMail", "account", accountKey(email)),
      ttl,
      limit,
    );
    return !isBlocked;
  }

  /** Forgets every count and known client. */
  clear(): void {
    this.storage.clear();
    this.knownClients.clear();
  }
}

function clientKey(email: string, ip: string): string {
  return sha256(`${accountKey(email)}:${clientIpKey(ip)}`);
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
