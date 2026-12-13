import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";

import { Analysis } from "src/base_modules/analyses/analysis.entity";
import { OrganizationsModule } from "src/base_modules/organizations/organizations.module";
import { Result } from "src/codeclarity_modules/results/result.entity";

import { AiScan } from "./ai-scan.entity";
import { AiScanCheckpoint } from "./ai-scan-checkpoint.entity";
import { AiScanEndpoint } from "./ai-scan-endpoint.entity";
import { AiScanEndpointConsent } from "./ai-scan-endpoint-consent.entity";
import { AiScanEndpointsController } from "./ai-scan-endpoints.controller";
import { AiScanEndpointsService } from "./ai-scan-endpoints.service";
import { AiScanFinding } from "./ai-scan-finding.entity";
import { AiScanFindingReview } from "./ai-scan-finding-review.entity";
import { AiScanFindingsController } from "./ai-scan-findings.controller";
import { AiScanFindingsService } from "./ai-scan-findings.service";
import { AiScanRecordFetcher } from "./ai-scan-record-fetcher";
import { AiScanStepPublisher } from "./ai-scan-step-publisher";
import { AiScanSweep } from "./ai-scan-sweep";
import { AiScansController } from "./ai-scans.controller";
import { AiScansService } from "./ai-scans.service";
import { RabbitMqAiScanStepPublisher } from "./rabbitmq-ai-scan-step-publisher";

@Module({
  imports: [
    OrganizationsModule,
    TypeOrmModule.forFeature(
      [
        AiScan,
        AiScanCheckpoint,
        AiScanEndpoint,
        AiScanEndpointConsent,
        AiScanFinding,
        AiScanFindingReview,
        Analysis,
        Result,
      ],
      "codeclarity",
    ),
  ],
  providers: [
    AiScansService,
    AiScanEndpointsService,
    AiScanFindingsService,
    AiScanSweep,
    AiScanRecordFetcher,
    { provide: AiScanStepPublisher, useClass: RabbitMqAiScanStepPublisher },
  ],
  exports: [AiScansService],
  controllers: [
    AiScansController,
    AiScanEndpointsController,
    AiScanFindingsController,
  ],
})
export class AiScansModule {}
