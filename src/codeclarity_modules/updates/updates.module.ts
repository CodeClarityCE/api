import { Module } from "@nestjs/common";

import { RemediationsModule } from "src/codeclarity_modules/remediations/remediations.module";

import { AvailableUpdatesService } from "./available-updates.service";
import { UpdatesController } from "./updates.controller";

/** The organization's available updates (see "Available update" in GLOSSARY.md). */
@Module({
  imports: [RemediationsModule],
  providers: [AvailableUpdatesService],
  controllers: [UpdatesController],
})
export class UpdatesModule {}
