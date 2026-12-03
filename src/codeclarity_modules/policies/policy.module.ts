import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";

import { LicensePolicyModule } from "./license/license.module";
import { Policy } from "./policy.entity";

@Module({
  imports: [
    LicensePolicyModule,
    TypeOrmModule.forFeature([Policy], "codeclarity"),
  ],
})
export class PolicyModule {}
