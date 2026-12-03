import { Module } from "@nestjs/common";

import { OrganizationsModule } from "src/base_modules/organizations/organizations.module";

import { ExceptionsController } from "./exceptions.controller";
import { ExceptionsService } from "./exceptions.service";

/** Vulnerability exceptions (see "Exception" in GLOSSARY.md). */
@Module({
  imports: [
    OrganizationsModule, // For OrganizationLoggerService
  ],
  providers: [ExceptionsService],
  controllers: [ExceptionsController],
})
export class ExceptionsModule {}
