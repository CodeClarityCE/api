import { Module } from "@nestjs/common";

import { AuthRateLimits } from "./auth-rate-limits";
import { BoundedThrottlerStorage } from "./bounded-throttler.storage";

/** The counts AuthRateLimit keeps, shared by the modules whose routes use it. */
@Module({
  providers: [BoundedThrottlerStorage, AuthRateLimits],
  exports: [BoundedThrottlerStorage, AuthRateLimits],
})
export class AuthRateLimitsModule {}
