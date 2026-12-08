import { Body, Controller, Get, Param, Post, Put, Res } from "@nestjs/common";
import { ApiOperation, ApiProduces, ApiTags } from "@nestjs/swagger";
import type { FastifyReply } from "fastify";

import { AuthenticatedUser } from "src/base_modules/auth/auth.types";
import { ApiAuthentication } from "src/decorators/ApiAuthDecorator";
import { ApiErrorDecorator } from "src/decorators/ApiException";
import { APIDocCreatedResponseDecorator } from "src/decorators/CrudResponse";
import { APIDocTypedManyResponseDecorator } from "src/decorators/TypedManyResponse";
import { APIDocTypedResponseDecorator } from "src/decorators/TypedResponse";
import { AuthUser } from "src/decorators/UserDecorator";
import { CreatedResponse, TypedResponse } from "src/types/apiResponses.types";
import {
  EntityNotFound,
  NotAuthenticated,
  NotAuthorized,
} from "src/types/error.types";

import { AiScanView } from "./ai-scan.entity";
import { AiScanCheckpointView } from "./ai-scan-checkpoint.entity";
import { AiScanHypothesisView } from "./ai-scan-hypothesis.entity";
import {
  AiScanEndpointUnavailable,
  AiScanHypothesisNotQueued,
  AiScanNotActive,
  AiScanOrgLimitReached,
  AiScanProjectBusy,
  AiScanRecordDeleted,
  AiScanRecordsUnavailable,
  AiScansNotEnabled,
  CheckpointAlreadyAnswered,
  InvalidCheckpointDecision,
  NoFinishedAnalysis,
} from "./ai-scans.errors";
import { AiScansService } from "./ai-scans.service";
import {
  AiScanCheckpointAnswerBody,
  AiScanCreateBody,
  AiScanEarlierRun,
  AiScanHypothesisSkipBody,
} from "./ai-scans.types";

@ApiAuthentication()
@Controller("/org/:org_id/projects/:project_id/ai_scans")
export class AiScansController {
  constructor(private readonly service: AiScansService) {}

  @ApiTags("AI scans")
  @ApiOperation({ description: "Queue an AI scan of the project (preview)." })
  @APIDocCreatedResponseDecorator()
  @ApiErrorDecorator({ statusCode: 401, errors: [NotAuthenticated] })
  @ApiErrorDecorator({
    statusCode: 403,
    errors: [NotAuthorized, AiScansNotEnabled],
  })
  @ApiErrorDecorator({ statusCode: 404, errors: [EntityNotFound] })
  @ApiErrorDecorator({
    statusCode: 409,
    errors: [
      NoFinishedAnalysis,
      AiScanEndpointUnavailable,
      AiScanProjectBusy,
      AiScanOrgLimitReached,
    ],
  })
  @Post("")
  async create(
    @AuthUser() user: AuthenticatedUser,
    @Body() body: AiScanCreateBody,
    @Param("org_id") orgId: string,
    @Param("project_id") projectId: string,
  ): Promise<CreatedResponse> {
    return { id: await this.service.create(orgId, projectId, body, user) };
  }

  @ApiTags("AI scans")
  @APIDocTypedManyResponseDecorator(AiScanView)
  @ApiErrorDecorator({ statusCode: 401, errors: [NotAuthenticated] })
  @ApiErrorDecorator({
    statusCode: 403,
    errors: [NotAuthorized, AiScansNotEnabled],
  })
  @ApiErrorDecorator({ statusCode: 404, errors: [EntityNotFound] })
  @Get("")
  async list(
    @AuthUser() user: AuthenticatedUser,
    @Param("org_id") orgId: string,
    @Param("project_id") projectId: string,
  ): Promise<TypedResponse<AiScanView[]>> {
    return { data: await this.service.list(orgId, projectId, user) };
  }

  @ApiTags("AI scans")
  @ApiOperation({
    description:
      "The latest finished scan of the commit a new scan would read, or null; the start dialog warns with it.",
  })
  @APIDocTypedResponseDecorator(AiScanEarlierRun)
  @ApiErrorDecorator({ statusCode: 401, errors: [NotAuthenticated] })
  @ApiErrorDecorator({ statusCode: 403, errors: [NotAuthorized] })
  @ApiErrorDecorator({ statusCode: 404, errors: [EntityNotFound] })
  @Get("earlier_run")
  async earlierRun(
    @AuthUser() user: AuthenticatedUser,
    @Param("org_id") orgId: string,
    @Param("project_id") projectId: string,
  ): Promise<TypedResponse<AiScanEarlierRun | null>> {
    return { data: await this.service.earlierRun(orgId, projectId, user) };
  }

  @ApiTags("AI scans")
  @APIDocTypedResponseDecorator(AiScanView)
  @ApiErrorDecorator({ statusCode: 401, errors: [NotAuthenticated] })
  @ApiErrorDecorator({
    statusCode: 403,
    errors: [NotAuthorized, AiScansNotEnabled],
  })
  @ApiErrorDecorator({ statusCode: 404, errors: [EntityNotFound] })
  @Get(":ai_scan_id")
  async get(
    @AuthUser() user: AuthenticatedUser,
    @Param("org_id") orgId: string,
    @Param("project_id") projectId: string,
    @Param("ai_scan_id") scanId: string,
  ): Promise<TypedResponse<AiScanView>> {
    return { data: await this.service.view(orgId, projectId, scanId, user) };
  }

  @ApiTags("AI scans")
  @ApiOperation({
    description:
      "Stop an AI scan: a queued scan ends at once; a running one ends its current probe, then checks the findings so far.",
  })
  @ApiErrorDecorator({ statusCode: 401, errors: [NotAuthenticated] })
  @ApiErrorDecorator({
    statusCode: 403,
    errors: [NotAuthorized, AiScansNotEnabled],
  })
  @ApiErrorDecorator({ statusCode: 404, errors: [EntityNotFound] })
  @ApiErrorDecorator({ statusCode: 409, errors: [AiScanNotActive] })
  @Post(":ai_scan_id/stop")
  async stop(
    @AuthUser() user: AuthenticatedUser,
    @Param("org_id") orgId: string,
    @Param("project_id") projectId: string,
    @Param("ai_scan_id") scanId: string,
  ): Promise<void> {
    await this.service.stop(orgId, projectId, scanId, user);
  }

  // Streams the service's archive to the raw reply; errors are thrown before any header.
  @ApiTags("AI scans")
  @ApiOperation({
    description:
      "Download the scan's record and source archive as .tar.zst; it contains your source code as sent to the model. ADMIN only (preview).",
  })
  @ApiProduces("application/zstd")
  @ApiErrorDecorator({ statusCode: 401, errors: [NotAuthenticated] })
  @ApiErrorDecorator({ statusCode: 403, errors: [NotAuthorized] })
  @ApiErrorDecorator({ statusCode: 404, errors: [EntityNotFound] })
  @ApiErrorDecorator({ statusCode: 410, errors: [AiScanRecordDeleted] })
  @ApiErrorDecorator({ statusCode: 503, errors: [AiScanRecordsUnavailable] })
  @Get(":ai_scan_id/record")
  async downloadRecord(
    @AuthUser() user: AuthenticatedUser,
    @Param("org_id") orgId: string,
    @Param("project_id") projectId: string,
    @Param("ai_scan_id") scanId: string,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const archive = await this.service.openRecord(
      orgId,
      projectId,
      scanId,
      user,
    );
    const name = scanId.replace(/[^0-9a-f-]/gi, "_");
    await reply
      .header(
        "content-disposition",
        `attachment; filename="ai-scan-${name}-record.tar.zst"`,
      )
      .header("content-type", "application/zstd")
      .send(archive);
  }

  @ApiTags("AI scans")
  @APIDocTypedManyResponseDecorator(AiScanCheckpointView)
  @ApiErrorDecorator({ statusCode: 401, errors: [NotAuthenticated] })
  @ApiErrorDecorator({
    statusCode: 403,
    errors: [NotAuthorized, AiScansNotEnabled],
  })
  @ApiErrorDecorator({ statusCode: 404, errors: [EntityNotFound] })
  @Get(":ai_scan_id/checkpoints")
  async listCheckpoints(
    @AuthUser() user: AuthenticatedUser,
    @Param("org_id") orgId: string,
    @Param("project_id") projectId: string,
    @Param("ai_scan_id") scanId: string,
  ): Promise<TypedResponse<AiScanCheckpointView[]>> {
    return {
      data: await this.service.listCheckpoints(orgId, projectId, scanId, user),
    };
  }

  @ApiTags("AI scans")
  @ApiOperation({
    description:
      "The scan's hypotheses so far; triage adds them slice by slice.",
  })
  @APIDocTypedManyResponseDecorator(AiScanHypothesisView)
  @ApiErrorDecorator({ statusCode: 401, errors: [NotAuthenticated] })
  @ApiErrorDecorator({
    statusCode: 403,
    errors: [NotAuthorized, AiScansNotEnabled],
  })
  @ApiErrorDecorator({ statusCode: 404, errors: [EntityNotFound] })
  @Get(":ai_scan_id/hypotheses")
  async listHypotheses(
    @AuthUser() user: AuthenticatedUser,
    @Param("org_id") orgId: string,
    @Param("project_id") projectId: string,
    @Param("ai_scan_id") scanId: string,
  ): Promise<TypedResponse<AiScanHypothesisView[]>> {
    return {
      data: await this.service.listHypotheses(orgId, projectId, scanId, user),
    };
  }

  @ApiTags("AI scans")
  @ApiOperation({
    description:
      "Skip a hypothesis, or take the skip back (MODERATOR): a queued one never starts, the one being investigated ends after its current pass and keeps its findings.",
  })
  @ApiErrorDecorator({ statusCode: 401, errors: [NotAuthenticated] })
  @ApiErrorDecorator({
    statusCode: 403,
    errors: [NotAuthorized, AiScansNotEnabled],
  })
  @ApiErrorDecorator({ statusCode: 404, errors: [EntityNotFound] })
  @ApiErrorDecorator({
    statusCode: 409,
    errors: [AiScanHypothesisNotQueued, AiScanNotActive],
  })
  @Put(":ai_scan_id/hypotheses/:hypothesis_key/skip")
  async skipHypothesis(
    @AuthUser() user: AuthenticatedUser,
    @Body() body: AiScanHypothesisSkipBody,
    @Param("org_id") orgId: string,
    @Param("project_id") projectId: string,
    @Param("ai_scan_id") scanId: string,
    @Param("hypothesis_key") key: string,
  ): Promise<void> {
    await this.service.skipHypothesis(
      orgId,
      projectId,
      scanId,
      key,
      body.skipped,
      user,
    );
  }

  @ApiTags("AI scans")
  @ApiOperation({
    description:
      "Answer a waiting checkpoint of a companion scan; the scan then applies the decision and goes on.",
  })
  @ApiErrorDecorator({ statusCode: 400, errors: [InvalidCheckpointDecision] })
  @ApiErrorDecorator({ statusCode: 401, errors: [NotAuthenticated] })
  @ApiErrorDecorator({
    statusCode: 403,
    errors: [NotAuthorized, AiScansNotEnabled],
  })
  @ApiErrorDecorator({ statusCode: 404, errors: [EntityNotFound] })
  @ApiErrorDecorator({
    statusCode: 409,
    errors: [CheckpointAlreadyAnswered, AiScanNotActive],
  })
  @Post(":ai_scan_id/checkpoints/:checkpoint_id/answer")
  async answerCheckpoint(
    @AuthUser() user: AuthenticatedUser,
    @Body() body: AiScanCheckpointAnswerBody,
    @Param("org_id") orgId: string,
    @Param("project_id") projectId: string,
    @Param("ai_scan_id") scanId: string,
    @Param("checkpoint_id") checkpointId: string,
  ): Promise<void> {
    await this.service.answerCheckpoint(
      orgId,
      projectId,
      scanId,
      checkpointId,
      body,
      user,
    );
  }
}
