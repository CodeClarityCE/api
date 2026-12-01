import { Module } from "@nestjs/common";

import { AvailableUpdatesService } from "./available-updates.service";
import { UpdatesController } from "./updates.controller";

/** The organization's available updates (see "Available update" in GLOSSARY.md). */
@Module({
  providers: [AvailableUpdatesService],
  controllers: [UpdatesController],
})
export class UpdatesModule {}
