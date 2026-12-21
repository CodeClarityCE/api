import { forwardRef, Module } from "@nestjs/common";

import { AuthModule } from "../auth/auth.module";
import { AuthRateLimitsModule } from "../auth/rate-limits/auth-rate-limits.module";
import { EmailModule } from "../email/email.module";
import { OrganizationTeardown } from "../organizations/organization-teardown";
import { ProjectRowsModule } from "../projects/project-rows.module";

import { UsersController } from "./users.controller";
import { UsersService } from "./users.service";

@Module({
  imports: [
    AuthRateLimitsModule,
    EmailModule,
    ProjectRowsModule,
    forwardRef(() => AuthModule), // Service-level circular dep: UsersService <-> AuthService
  ],
  exports: [UsersService],
  providers: [UsersService, OrganizationTeardown],
  controllers: [UsersController],
})
export class UsersModule {}
