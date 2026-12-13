import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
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

import { AiScanConsentText } from "./ai-scan-consent";
import {
  AiScanConsentBody,
  AiScanConsentView,
  AiScanEndpointCreateBody,
  AiScanEndpointPreflight,
  AiScanEndpointTestResult,
  AiScanEndpointUpdateBody,
  AiScanEndpointVerifyBody,
  AiScanEndpointView,
  AnthropicPrices,
} from "./ai-scan-endpoint.types";
import { AiScanEndpointsService } from "./ai-scan-endpoints.service";
import {
  AiScanConsentOutdated,
  AiScanEndpointAddressNotAllowed,
  AiScanEndpointConsentMissing,
  AiScanEndpointIncomplete,
  AiScanEndpointKeyRequired,
  AiScanPriceTableRequired,
  AiScanSecretsUnavailable,
} from "./ai-scans.errors";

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

  @ApiOperation({
    description:
      "The release-shipped Anthropic prices that prefill the form (ADMIN); check them against your contract.",
  })
  @APIDocTypedResponseDecorator(AnthropicPrices)
  @ApiErrorDecorator({ statusCode: 401, errors: [NotAuthenticated] })
  @ApiErrorDecorator({ statusCode: 403, errors: [NotAuthorized] })
  @Get("anthropic_prices")
  async prices(
    @AuthUser() user: AuthenticatedUser,
    @Param("org_id") orgId: string,
  ): Promise<TypedResponse<AnthropicPrices>> {
    return { data: await this.service.prices(orgId, user) };
  }

  @ApiOperation({
    description:
      "The consent screen's text for a hosted endpoint's model and base URL (ADMIN); send its version back with the consent.",
  })
  @APIDocTypedResponseDecorator(AiScanConsentText)
  @ApiErrorDecorator({ statusCode: 401, errors: [NotAuthenticated] })
  @ApiErrorDecorator({ statusCode: 403, errors: [NotAuthorized] })
  @Get("consent_text")
  async consentText(
    @AuthUser() user: AuthenticatedUser,
    @Param("org_id") orgId: string,
    @Query("model") model?: string,
    @Query("base_url") baseUrl?: string,
  ): Promise<TypedResponse<AiScanConsentText>> {
    return {
      data: await this.service.consentText(orgId, model, baseUrl, user),
    };
  }

  @ApiOperation({
    description:
      "Add an AI scan endpoint (ADMIN). An Anthropic key is stored encrypted and never returned.",
  })
  @APIDocCreatedResponseDecorator()
  @ApiErrorDecorator({
    statusCode: 400,
    errors: [
      AiScanEndpointAddressNotAllowed,
      AiScanEndpointIncomplete,
      AiScanEndpointKeyRequired,
      AiScanPriceTableRequired,
      AiScanEndpointConsentMissing,
      AiScanConsentOutdated,
    ],
  })
  @ApiErrorDecorator({ statusCode: 503, errors: [AiScanSecretsUnavailable] })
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
      "Check unsaved endpoint values (ADMIN): Ollama version, model tag and served context; Anthropic model lookup with the key.",
  })
  @APIDocTypedResponseDecorator(AiScanEndpointPreflight)
  @ApiErrorDecorator({ statusCode: 400, errors: [AiScanEndpointKeyRequired] })
  @ApiErrorDecorator({ statusCode: 503, errors: [AiScanSecretsUnavailable] })
  @ApiErrorDecorator({ statusCode: 401, errors: [NotAuthenticated] })
  @ApiErrorDecorator({ statusCode: 403, errors: [NotAuthorized] })
  @Post("verify")
  @HttpCode(200)
  async verify(
    @AuthUser() user: AuthenticatedUser,
    @Param("org_id") orgId: string,
    @Body() body: AiScanEndpointVerifyBody,
  ): Promise<TypedResponse<AiScanEndpointPreflight>> {
    return { data: await this.service.verify(orgId, body, user) };
  }

  @ApiOperation({
    description:
      "Change an endpoint (ADMIN); running scans keep the settings they started with, except a replaced key, used at their next request.",
  })
  @ApiErrorDecorator({
    statusCode: 400,
    errors: [
      AiScanEndpointAddressNotAllowed,
      AiScanEndpointIncomplete,
      AiScanEndpointKeyRequired,
      AiScanPriceTableRequired,
      AiScanEndpointConsentMissing,
      AiScanConsentOutdated,
    ],
  })
  @ApiErrorDecorator({ statusCode: 503, errors: [AiScanSecretsUnavailable] })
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

  @ApiOperation({
    description:
      "Every consent given for a hosted endpoint, newest first (ADMIN).",
  })
  @APIDocTypedManyResponseDecorator(AiScanConsentView)
  @ApiErrorDecorator({ statusCode: 401, errors: [NotAuthenticated] })
  @ApiErrorDecorator({ statusCode: 403, errors: [NotAuthorized] })
  @ApiErrorDecorator({ statusCode: 404, errors: [EntityNotFound] })
  @Get(":endpoint_id/consents")
  async consents(
    @AuthUser() user: AuthenticatedUser,
    @Param("org_id") orgId: string,
    @Param("endpoint_id") id: string,
  ): Promise<TypedResponse<AiScanConsentView[]>> {
    return { data: await this.service.consentHistory(orgId, id, user) };
  }

  @ApiOperation({
    description:
      "Consent to send code to a hosted endpoint as it is now (ADMIN): renews consent, or re-enables the endpoint after a withdrawal.",
  })
  @APIDocCreatedResponseDecorator()
  @ApiErrorDecorator({
    statusCode: 400,
    errors: [AiScanEndpointConsentMissing, AiScanConsentOutdated],
  })
  @ApiErrorDecorator({ statusCode: 401, errors: [NotAuthenticated] })
  @ApiErrorDecorator({ statusCode: 403, errors: [NotAuthorized] })
  @ApiErrorDecorator({ statusCode: 404, errors: [EntityNotFound] })
  @Post(":endpoint_id/consent")
  async giveConsent(
    @AuthUser() user: AuthenticatedUser,
    @Param("org_id") orgId: string,
    @Param("endpoint_id") id: string,
    @Body() body: AiScanConsentBody,
  ): Promise<CreatedResponse> {
    return { id: await this.service.giveConsent(orgId, id, body, user) };
  }

  @ApiOperation({
    description:
      'Withdraw consent (ADMIN): the endpoint is disabled and its active scans stop with "Consent withdrawn." Code already sent cannot be recalled.',
  })
  @ApiErrorDecorator({ statusCode: 401, errors: [NotAuthenticated] })
  @ApiErrorDecorator({ statusCode: 403, errors: [NotAuthorized] })
  @ApiErrorDecorator({ statusCode: 404, errors: [EntityNotFound] })
  @Delete(":endpoint_id/consent")
  async withdrawConsent(
    @AuthUser() user: AuthenticatedUser,
    @Param("org_id") orgId: string,
    @Param("endpoint_id") id: string,
  ): Promise<void> {
    await this.service.withdrawConsent(orgId, id, user);
  }
}
