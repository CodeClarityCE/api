import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";

import { Analysis } from "src/base_modules/analyses/analysis.entity";
import { Result } from "src/codeclarity_modules/results/result.entity";

import { AiScan } from "./ai-scan.entity";
import { AiScanFinding } from "./ai-scan-finding.entity";
import { AiScanFindingReview } from "./ai-scan-finding-review.entity";
import { AiScanFindingsController } from "./ai-scan-findings.controller";
import { AiScanFindingsService } from "./ai-scan-findings.service";
import { AiScanSweep } from "./ai-scan-sweep";
import { AiScansController } from "./ai-scans.controller";
import { AiScansService } from "./ai-scans.service";

@Module({
  imports: [
    TypeOrmModule.forFeature(
      [AiScan, AiScanFinding, AiScanFindingReview, Analysis, Result],
      "codeclarity",
    ),
  ],
  providers: [AiScansService, AiScanFindingsService, AiScanSweep],
  controllers: [AiScansController, AiScanFindingsController],
})
export class AiScansModule {}
