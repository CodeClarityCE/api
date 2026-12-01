import { Module } from "@nestjs/common";

import { OrganizationsModule } from "src/base_modules/organizations/organizations.module";
import { RemediationsModule } from "src/codeclarity_modules/remediations/remediations.module";

import { AvailableUpdatesService } from "./available-updates.service";
import { UpdateHoldsController } from "./update-holds.controller";
import { UpdateHoldsService } from "./update-holds.service";
import { UpdatesController } from "./updates.controller";

/** The organization's available updates (see "Available update" in GLOSSARY.md). */
@Module({
  imports: [
    OrganizationsModule, // For OrganizationLoggerService
    RemediationsModule,
  ],
  providers: [AvailableUpdatesService, UpdateHoldsService],
  controllers: [UpdatesController, UpdateHoldsController],
})
export class UpdatesModule {}
