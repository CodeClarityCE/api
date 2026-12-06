import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
} from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";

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

import {
  AiScanEndpointCreateBody,
  AiScanEndpointPreflight,
  AiScanEndpointTestResult,
  AiScanEndpointUpdateBody,
  AiScanEndpointView,
} from "./ai-scan-endpoint.types";
import { AiScanEndpointsService } from "./ai-scan-endpoints.service";
import { AiScanEndpointAddressNotAllowed } from "./ai-scans.errors";

@ApiAuthentication()
@ApiTags("AI scans")
@Controller("/org/:org_id/ai_scan_endpoints")
export class AiScanEndpointsController {
  constructor(private readonly service: AiScanEndpointsService) {}

  @ApiOperation({
    description:
      "The organization's AI scan endpoints; MODERATORs also see status, ADMINs every field.",
  })
  @APIDocTypedManyResponseDecorator(AiScanEndpointView)
  @ApiErrorDecorator({ statusCode: 401, errors: [NotAuthenticated] })
  @ApiErrorDecorator({ statusCode: 403, errors: [NotAuthorized] })
  @Get("")
  async list(
    @AuthUser() user: AuthenticatedUser,
    @Param("org_id") orgId: string,
  ): Promise<TypedResponse<AiScanEndpointView[]>> {
    return { data: await this.service.list(orgId, user) };
  }

  @ApiOperation({ description: "Add an AI scan endpoint (ADMIN)." })
  @APIDocCreatedResponseDecorator()
  @ApiErrorDecorator({
    statusCode: 400,
    errors: [AiScanEndpointAddressNotAllowed],
  })
  @ApiErrorDecorator({ statusCode: 401, errors: [NotAuthenticated] })
  @ApiErrorDecorator({ statusCode: 403, errors: [NotAuthorized] })
  @Post("")
  async create(
    @AuthUser() user: AuthenticatedUser,
    @Param("org_id") orgId: string,
    @Body() body: AiScanEndpointCreateBody,
  ): Promise<CreatedResponse> {
    return { id: await this.service.create(orgId, body, user) };
  }

  @ApiOperation({
    description:
      "Check unsaved endpoint values: version, model tag and served context (ADMIN).",
  })
  @APIDocTypedResponseDecorator(AiScanEndpointPreflight)
  @ApiErrorDecorator({ statusCode: 401, errors: [NotAuthenticated] })
  @ApiErrorDecorator({ statusCode: 403, errors: [NotAuthorized] })
  @Post("verify")
  @HttpCode(200)
  async verify(
    @AuthUser() user: AuthenticatedUser,
    @Param("org_id") orgId: string,
    @Body() body: AiScanEndpointCreateBody,
  ): Promise<TypedResponse<AiScanEndpointPreflight>> {
    return { data: await this.service.verify(orgId, body, user) };
  }

  @ApiOperation({
    description:
      "Change an endpoint (ADMIN); running scans keep the settings they started with.",
  })
  @ApiErrorDecorator({
    statusCode: 400,
    errors: [AiScanEndpointAddressNotAllowed],
  })
  @ApiErrorDecorator({ statusCode: 401, errors: [NotAuthenticated] })
  @ApiErrorDecorator({ statusCode: 403, errors: [NotAuthorized] })
  @ApiErrorDecorator({ statusCode: 404, errors: [EntityNotFound] })
  @Patch(":endpoint_id")
  async update(
    @AuthUser() user: AuthenticatedUser,
    @Param("org_id") orgId: string,
    @Param("endpoint_id") id: string,
    @Body() body: AiScanEndpointUpdateBody,
  ): Promise<void> {
    await this.service.update(orgId, id, body, user);
  }

  @ApiOperation({
    description:
      'Delete an endpoint (ADMIN); its active scans stop with "Endpoint no longer available."',
  })
  @ApiErrorDecorator({ statusCode: 401, errors: [NotAuthenticated] })
  @ApiErrorDecorator({ statusCode: 403, errors: [NotAuthorized] })
  @ApiErrorDecorator({ statusCode: 404, errors: [EntityNotFound] })
  @Delete(":endpoint_id")
  async remove(
    @AuthUser() user: AuthenticatedUser,
    @Param("org_id") orgId: string,
    @Param("endpoint_id") id: string,
  ): Promise<void> {
    await this.service.remove(orgId, id, user);
  }

  @ApiOperation({
    description:
      "Run the preflight on a saved endpoint and store its status (ADMIN).",
  })
  @APIDocTypedResponseDecorator(AiScanEndpointTestResult)
  @ApiErrorDecorator({ statusCode: 401, errors: [NotAuthenticated] })
  @ApiErrorDecorator({ statusCode: 403, errors: [NotAuthorized] })
  @ApiErrorDecorator({ statusCode: 404, errors: [EntityNotFound] })
  @Post(":endpoint_id/test")
  @HttpCode(200)
  async test(
    @AuthUser() user: AuthenticatedUser,
    @Param("org_id") orgId: string,
    @Param("endpoint_id") id: string,
  ): Promise<TypedResponse<AiScanEndpointTestResult>> {
    return { data: await this.service.test(orgId, id, user) };
  }
}
