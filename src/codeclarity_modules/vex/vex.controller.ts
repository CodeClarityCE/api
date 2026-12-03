import {
  Controller,
  Get,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Query,
  Res,
} from "@nestjs/common";
import { ApiOperation, ApiProduces, ApiQuery, ApiTags } from "@nestjs/swagger";
import type { FastifyReply } from "fastify";

import { AuthenticatedUser } from "src/base_modules/auth/auth.types";
import { OrganizationTokenScope } from "src/base_modules/organizations/tokens/organization-token.types";
import { SBOMService } from "src/codeclarity_modules/results/sbom/sbom.service";
import { ApiErrorDecorator } from "src/decorators/ApiException";
import { AllowOrganizationToken } from "src/decorators/OrganizationTokenDecorator";
import { AuthUser } from "src/decorators/UserDecorator";
import {
  EntityNotFound,
  NotAuthenticated,
  NotAuthorized,
} from "src/types/error.types";

import { toCycloneDx } from "./cyclonedx";
import { toOpenVex } from "./openvex";
import { VexAnalysisNotAvailable } from "./vex.errors";
import { VexService } from "./vex.service";
import { VexFormat, type VexSubject } from "./vex.types";
import { VexClock } from "./vex-clock";

const CYCLONEDX_TYPE = "application/vnd.cyclonedx+json; version=1.6";

// The download's file name keeps only these characters; the frontend's useVexDownload.ts copies the rule.
const UNSAFE_FILE_NAME = /[^A-Za-z0-9._-]/g;

// How each format is built and served.
const FORMATS: Record<
  VexFormat,
  {
    contentType: string;
    build: (
      subject: VexSubject,
      sbom: SBOMService,
      at: Date,
    ) => Promise<object> | object;
  }
> = {
  [VexFormat.OpenVex]: {
    contentType: "application/json",
    build: (subject, _sbom, at) => toOpenVex(subject, at),
  },
  [VexFormat.CycloneDx]: {
    contentType: CYCLONEDX_TYPE,
    build: async (subject, sbom, at) =>
      toCycloneDx(
        subject,
        await sbom.analysisDependencies(subject.analysis_id),
        at,
      ),
  },
};

@ApiTags("VEX")
@Controller("/org/:org_id/projects/:project_id/vex")
export class VexController {
  constructor(
    private readonly service: VexService,
    private readonly sbom: SBOMService,
    private readonly clock: VexClock,
  ) {}

  // Writes to the raw reply so the file downloads; errors are thrown before any header.
  @Get()
  @ApiOperation({
    summary: "Export a VEX document for a project",
    description:
      "States every shown and excepted vulnerability instance of the project's current analysis, or of `analysis_id`. Answers 409 VexAnalysisNotAvailable when there is no analysis with stored vulnerability results.",
  })
  @ApiQuery({ name: "format", enum: VexFormat })
  @ApiQuery({ name: "analysis_id", required: false })
  @ApiProduces("application/json", CYCLONEDX_TYPE)
  @ApiErrorDecorator({ statusCode: 401, errors: [NotAuthenticated] })
  @ApiErrorDecorator({ statusCode: 403, errors: [NotAuthorized] })
  @ApiErrorDecorator({ statusCode: 404, errors: [EntityNotFound] })
  @ApiErrorDecorator({ statusCode: 409, errors: [VexAnalysisNotAvailable] })
  @AllowOrganizationToken(OrganizationTokenScope.READ)
  async export(
    @Param("org_id") orgId: string,
    @Param("project_id", ParseUUIDPipe) projectId: string,
    @AuthUser() user: AuthenticatedUser,
    @Query("format", new ParseEnumPipe(VexFormat)) format: VexFormat,
    @Res() reply: FastifyReply,
    @Query("analysis_id", new ParseUUIDPipe({ optional: true }))
    analysisId?: string,
  ): Promise<void> {
    const at = this.clock.now();
    const subject = await this.service.subject(
      orgId,
      projectId,
      analysisId,
      user,
      at,
    );
    const { build, contentType } = FORMATS[format];
    const document = await build(subject, this.sbom, at);
    const name = subject.project_name.replace(UNSAFE_FILE_NAME, "_");
    await reply
      .header(
        "content-disposition",
        `attachment; filename="${name}.${format}.json"`,
      )
      // A literal content type so the body is never served as HTML.
      .header("content-type", `${contentType}; charset=utf-8`)
      .send(JSON.stringify(document));
  }
}
