import { Module } from "@nestjs/common";

import { RemediationsModule } from "src/codeclarity_modules/remediations/remediations.module";

import { VexController } from "./vex.controller";
import { VexService } from "./vex.service";
import { VexClock } from "./vex-clock";

/** VEX documents of projects (see "VEX document" in GLOSSARY.md). */
@Module({
  imports: [RemediationsModule],
  providers: [VexService, VexClock],
  controllers: [VexController],
})
export class VexModule {}
