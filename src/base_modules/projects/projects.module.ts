import { forwardRef, Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";

import { Project } from "src/base_modules/projects/project.entity";
import { RepositoryCache } from "src/base_modules/projects/repositoryCache.entity";
import { AiScansModule } from "src/codeclarity_modules/ai_scans/ai-scans.module";
import { ResultsModule } from "src/codeclarity_modules/results/results.module";

import { AnalysesModule } from "../analyses/analyses.module";
import { FileModule } from "../file/file.module";
import { GithubModule } from "../integrations/github/github.module";
import { GitlabModule } from "../integrations/gitlab/gitlab.module";
import { IntegrationsModule } from "../integrations/integrations.module";
import { OrganizationsModule } from "../organizations/organizations.module";

import { ProjectRowsModule } from "./project-rows.module";
import { ProjectSettingsController } from "./project-settings.controller";
import { ProjectSettingsService } from "./project-settings.service";
import { ProjectMemberService } from "./projectMember.service";
import { ProjectController } from "./projects.controller";
import { ProjectService } from "./projects.service";

@Module({
  imports: [
    OrganizationsModule, // For OrganizationLoggerService
    FileModule,
    ProjectRowsModule,
    IntegrationsModule,
    GithubModule,
    GitlabModule,
    forwardRef(() => AnalysesModule),
    forwardRef(() => ResultsModule),
    AiScansModule,
    TypeOrmModule.forFeature([Project, RepositoryCache], "codeclarity"),
  ],
  exports: [ProjectService, ProjectMemberService],
  providers: [ProjectMemberService, ProjectService, ProjectSettingsService],
  controllers: [ProjectController, ProjectSettingsController],
})
export class ProjectsModule {}
