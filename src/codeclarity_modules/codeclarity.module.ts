import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { TypeOrmModule } from "@nestjs/typeorm";

import { defaultOptions } from "src/datasources/base-options";

import { AiScansModule } from "./ai_scans/ai-scans.module";
import { DashboardModule } from "./dashboard/dashboard.module";
import { DatasetsModule } from "./datasets/datasets.module";
import { ExceptionsModule } from "./exceptions/exceptions.module";
import { ExperimentsModule } from "./experiments/experiments.module";
import { KnowledgeModule } from "./knowledge/knowledge.module";
import { PolicyModule } from "./policies/policy.module";
import { ResultsModule } from "./results/results.module";
import { TicketsModule } from "./tickets/tickets.module";
import { UpdatesModule } from "./updates/updates.module";
import { VexModule } from "./vex/vex.module";
import { VulnerabilityInstancesModule } from "./vulnerability_instances/vulnerability-instances.module";

@Module({
  imports: [
    ResultsModule,
    PolicyModule,
    KnowledgeModule,
    DashboardModule,
    TicketsModule,
    DatasetsModule,
    ExperimentsModule,
    VulnerabilityInstancesModule,
    UpdatesModule,
    ExceptionsModule,
    VexModule,
    AiScansModule,
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      name: "knowledge",
      useFactory: () => ({
        name: "knowledge",
        ...defaultOptions,
        autoLoadEntities: true,
        // Tests that seed knowledge rows point this at a scratch database.
        database:
          process.env["ENV"] === "test"
            ? (process.env["KNOWLEDGE_TEST_DB_NAME"] ?? "knowledge")
            : "knowledge",
        migrations: ["dist/migrations/knowledge/*.js"],
      }),
    }),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      name: "codeclarity",
      useFactory: () => {
        const isTs = __filename.endsWith(".ts");
        return {
          name: "codeclarity",
          ...defaultOptions,
          // Use explicit entity glob patterns instead of autoLoadEntities
          // This ensures ONLY entities matching these patterns are loaded
          // Entities from forFeature() work because they're loaded via glob first
          entities: [
            // Base modules (excluding plugins entity which belongs to 'plugins' DB)
            isTs
              ? "src/base_modules/!(plugins)/**/*.entity.ts"
              : "dist/base_modules/!(plugins)/**/*.entity.js",
            // CodeClarity modules: results, policies, dashboard (excluding knowledge)
            // Knowledge entities belong in 'knowledge' DB only
            isTs
              ? "src/codeclarity_modules/!(knowledge)/**/*.entity.ts"
              : "dist/codeclarity_modules/!(knowledge)/**/*.entity.js",
          ],
          // Tests truncate tables, so they get their own database.
          database:
            process.env["ENV"] === "test"
              ? (process.env["CODECLARITY_TEST_DB_NAME"] ?? "codeclarity_test")
              : "codeclarity",
          migrations: ["dist/migrations/codeclarity/*.js"],
        };
      },
    }),
  ],
})
export class CodeClarityModule {}
