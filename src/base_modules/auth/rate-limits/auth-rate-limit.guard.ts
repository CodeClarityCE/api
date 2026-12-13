import {
  applyDecorators,
  type ExecutionContext,
  Inject,
  Injectable,
  SetMetadata,
  UseGuards,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { ApiExtraModels, ApiResponse, getSchemaPath } from "@nestjs/swagger";
import { ThrottlerGuard } from "@nestjs/throttler";
import type { FastifyReply, FastifyRequest } from "fastify";

import { ApiErrorDecorator } from "src/decorators/ApiException";
import type { DocDecorator } from "src/decorators/DocDecorator";
import { Status } from "src/types/apiResponses.types";
import { CrossSiteRequestRefused, PublicAPIError } from "src/types/error.types";

import { CrossSiteGuard } from "../guards/cross-site.guard";

import {
  accountKey,
  AUTH_RATE_LIMITS,
  type AuthRateLimitKind,
  AuthRateLimits,
  clientIpKey,
  rateLimitKey,
} from "./auth-rate-limits";
import { BoundedThrottlerStorage } from "./bounded-throttler.storage";

const KIND = "auth-rate-limit";

/**
 * Refuses another site's requests to a public route, then limits it per client IP and per account.
 * Documents the 403 and the 429 it answers.
 */
export function AuthRateLimit(kind: AuthRateLimitKind): DocDecorator {
  return applyDecorators(
    SetMetadata(KIND, kind),
    // In this order, so requests another site's page sends do not count towards the limits.
    UseGuards(CrossSiteGuard, AuthRateLimitGuard),
    ApiErrorDecorator({ statusCode: 403, errors: [CrossSiteRequestRefused] }),
    ApiExtraModels(PublicAPIError),
    ApiResponse({
      status: 429,
      description:
        "Too many requests from this client or for this account. Retry-After says when to try again.",
      headers: {
        "Retry-After": {
          description: "Seconds until the next request can pass",
          schema: { type: "integer" },
        },
      },
      content: {
        "application/json": {
          schema: { $ref: getSchemaPath(PublicAPIError) },
          example: {
            status_code: 429,
            status: Status.Failure,
            error_code: "TooManyRequests",
            error_message: "ThrottlerException: Too Many Requests",
          },
        },
      },
    }),
  );
}

/** The throttler guard of AuthRateLimit, with its own limits and counts, apart from error reports'. */
@Injectable()
class AuthRateLimitGuard extends ThrottlerGuard {
  constructor(
    // Injected by name, or Nest passes what ThrottlerGuard declares for these positions.
    @Inject(BoundedThrottlerStorage) storage: BoundedThrottlerStorage,
    @Inject(AuthRateLimits) rateLimits: AuthRateLimits,
    reflector: Reflector,
  ) {
    const kindOf = (context: ExecutionContext): AuthRateLimitKind =>
      reflector.get<AuthRateLimitKind>(KIND, context.getHandler());
    const limitsOf = (
      context: ExecutionContext,
    ): (typeof AUTH_RATE_LIMITS)[AuthRateLimitKind] =>
      AUTH_RATE_LIMITS[kindOf(context)];

    super(
      {
        // No count headers: they would tell a client about others' tries on an account.
        setHeaders: false,
        generateKey: (context, tracker, name) =>
          rateLimitKey(kindOf(context), name, tracker),
        // Checked in this order, so a request the IP limit refuses does not count for the account.
        throttlers: [
          {
            name: "ip",
            limit: (context) => limitsOf(context).ip.limit,
            ttl: (context) => limitsOf(context).ip.ttl,
            getTracker: (req) => clientIpKey((req as FastifyRequest).ip),
          },
          {
            name: "account",
            limit: (context) => limitsOf(context).account?.limit ?? 0,
            ttl: (context) => limitsOf(context).account?.ttl ?? 0,
            skipIf: (context) => {
              const req = context.switchToHttp().getRequest<FastifyRequest>();
              const email = emailOf(req);
              return (
                !limitsOf(context).account ||
                email === undefined ||
                rateLimits.isKnownClient(email, req.ip)
              );
            },
            getTracker: (req) =>
              accountKey(emailOf(req as FastifyRequest) ?? ""),
          },
        ],
      },
      storage,
      reflector,
    );
  }

  protected override async throwThrottlingException(
    ...[context, detail]: Parameters<ThrottlerGuard["throwThrottlingException"]>
  ): Promise<void> {
    context
      .switchToHttp()
      .getResponse<FastifyReply>()
      .header("Retry-After", detail.timeToBlockExpire);
    await super.throwThrottlingException(context, detail);
  }
}

// The email in the body, which is not validated yet when guards run.
function emailOf(request: FastifyRequest): string | undefined {
  const email = (request.body as { email?: unknown } | null | undefined)?.email;
  return typeof email === "string" ? email : undefined;
}
