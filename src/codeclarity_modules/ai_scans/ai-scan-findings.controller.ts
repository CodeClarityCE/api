import { Body, Controller, Get, Param, Post, Res } from "@nestjs/common";
import { ApiOperation, ApiProduces, ApiTags } from "@nestjs/swagger";
import type { FastifyReply } from "fastify";

import { AuthenticatedUser } from "src/base_modules/auth/auth.types";
import { ApiAuthentication } from "src/decorators/ApiAuthDecorator";
import { ApiErrorDecorator } from "src/decorators/ApiException";
import { APIDocCreatedResponseDecorator } from "src/decorators/CrudResponse";
import { AuthUser } from "src/decorators/UserDecorator";
import { CreatedResponse, TypedResponse } from "src/types/apiResponses.types";
import {
  EntityNotFound,
  NotAuthenticated,
  NotAuthorized,
} from "src/types/error.types";

import {
  AiScanFindingsService,
  type FindingList,
  type FindingPage,
  type FindingReviewView,
  type FindingTicket,
} from "./ai-scan-findings.service";
import {
  AiScansNotEnabled,
  InvalidReviewExpiry,
  ReviewStatementRequired,
} from "./ai-scans.errors";
import {
  AiScanFindingReviewBody,
  AiScanFindingTicketBody,
} from "./ai-scans.types";

@ApiAuthentication()
@ApiTags("AI scans")
@ApiErrorDecorator({ statusCode: 401, errors: [NotAuthenticated] })
@ApiErrorDecorator({
  statusCode: 403,
  errors: [NotAuthorized, AiScansNotEnabled],
})
@ApiErrorDecorator({ statusCode: 404, errors: [EntityNotFound] })
@Controller("/org/:org_id/projects/:project_id/ai_scans/:ai_scan_id")
export class AiScanFindingsController {
  constructor(private readonly service: AiScanFindingsService) {}

  @ApiOperation({
    description:
      "Every finding of the scan, with the verifier's verdict and the review state (preview).",
  })
  @Get("findings")
  async list(
    @AuthUser() user: AuthenticatedUser,
    @Param("org_id") orgId: string,
    @Param("project_id") projectId: string,
    @Param("ai_scan_id") scanId: string,
  ): Promise<TypedResponse<FindingList>> {
    return {
      data: await this.service.list(orgId, projectId, scanId, user),
    };
  }

  @ApiOperation({
    description:
      "One finding by id or key (F3); a merged member's key opens its root (preview).",
  })
  @Get("findings/:finding")
  async get(
    @AuthUser() user: AuthenticatedUser,
    @Param("org_id") orgId: string,
    @Param("project_id") projectId: string,
    @Param("ai_scan_id") scanId: string,
    @Param("finding") finding: string,
  ): Promise<TypedResponse<FindingPage>> {
    return {
      data: await this.service.get(orgId, projectId, scanId, finding, user),
    };
  }

  @ApiOperation({ description: "A finding's review history, newest first." })
  @Get("findings/:finding/reviews")
  async reviews(
    @AuthUser() user: AuthenticatedUser,
    @Param("org_id") orgId: string,
    @Param("project_id") projectId: string,
    @Param("ai_scan_id") scanId: string,
    @Param("finding") finding: string,
  ): Promise<TypedResponse<FindingReviewView[]>> {
    return {
      data: await this.service.reviewHistory(
        orgId,
        projectId,
        scanId,
        finding,
        user,
      ),
    };
  }

  @ApiOperation({
    description:
      "Review a finding: Confirmed, False positive and Fixed need USER, Accepted risk needs ADMIN and an expiry.",
  })
  @APIDocCreatedResponseDecorator()
  @ApiErrorDecorator({
    statusCode: 400,
    errors: [ReviewStatementRequired, InvalidReviewExpiry],
  })
  @Post("findings/:finding/reviews")
  async review(
    @AuthUser() user: AuthenticatedUser,
    @Param("org_id") orgId: string,
    @Param("project_id") projectId: string,
    @Param("ai_scan_id") scanId: string,
    @Param("finding") finding: string,
    @Body() body: AiScanFindingReviewBody,
  ): Promise<CreatedResponse> {
    return {
      id: await this.service.review(
        orgId,
        projectId,
        scanId,
        finding,
        body,
        user,
      ),
    };
  }

  @ApiOperation({
    description:
      "Make a ticket of the finding, or return the ticket it already has; later scans of the same finding keep it (preview).",
  })
  @Post("findings/:finding/ticket")
  async ticket(
    @AuthUser() user: AuthenticatedUser,
    @Param("org_id") orgId: string,
    @Param("project_id") projectId: string,
    @Param("ai_scan_id") scanId: string,
    @Param("finding") finding: string,
    @Body() body: AiScanFindingTicketBody,
  ): Promise<TypedResponse<FindingTicket>> {
    return {
      data: await this.service.createTicket(
        orgId,
        projectId,
        scanId,
        finding,
        body,
        user,
      ),
    };
  }

  // Writes to the raw reply so the file downloads; errors are thrown before any header.
  @ApiOperation({
    description:
      "The scan's findings as SARIF 2.1.0, without refuted, fixed and false positive findings; accepted risks are suppressions (preview).",
  })
  @ApiProduces("application/sarif+json")
  @Get("sarif")
  async sarif(
    @AuthUser() user: AuthenticatedUser,
    @Param("org_id") orgId: string,
    @Param("project_id") projectId: string,
    @Param("ai_scan_id") scanId: string,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const log = await this.service.sarif(orgId, projectId, scanId, user);
    const name = scanId.replace(/[^0-9a-f-]/gi, "_");
    await reply
      .header(
        "content-disposition",
        `attachment; filename="ai-scan-${name}.sarif"`,
      )
      .header("content-type", "application/sarif+json; charset=utf-8")
      .send(JSON.stringify(log));
  }
}
