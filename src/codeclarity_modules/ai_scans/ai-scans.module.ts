import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";

import { Analysis } from "src/base_modules/analyses/analysis.entity";
import { Result } from "src/codeclarity_modules/results/result.entity";

import { AiScan } from "./ai-scan.entity";
import { AiScansController } from "./ai-scans.controller";
import { AiScansService } from "./ai-scans.service";

@Module({
  imports: [
    TypeOrmModule.forFeature([AiScan, Analysis, Result], "codeclarity"),
  ],
  providers: [AiScansService],
  controllers: [AiScansController],
})
export class AiScansModule {}
