import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";

import { Analysis } from "src/base_modules/analyses/analysis.entity";
import { Result } from "src/codeclarity_modules/results/result.entity";

import { AiScan } from "./ai-scan.entity";
import { AiScanCheckpoint } from "./ai-scan-checkpoint.entity";
import { AiScanStepPublisher } from "./ai-scan-step-publisher";
import { AiScansController } from "./ai-scans.controller";
import { AiScansService } from "./ai-scans.service";
import { RabbitMqAiScanStepPublisher } from "./rabbitmq-ai-scan-step-publisher";

@Module({
  imports: [
    TypeOrmModule.forFeature(
      [AiScan, AiScanCheckpoint, Analysis, Result],
      "codeclarity",
    ),
  ],
  providers: [
    AiScansService,
    { provide: AiScanStepPublisher, useClass: RabbitMqAiScanStepPublisher },
  ],
  controllers: [AiScansController],
})
export class AiScansModule {}
