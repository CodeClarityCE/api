import { Controller, Get, Param, Query } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";

import { AuthenticatedUser } from "src/base_modules/auth/auth.types";
import { OrganizationTokenScope } from "src/base_modules/organizations/tokens/organization-token.types";
import { ApiErrorDecorator } from "src/decorators/ApiException";
import { AllowOrganizationToken } from "src/decorators/OrganizationTokenDecorator";
import { APIDocTypedResponseDecorator } from "src/decorators/TypedResponse";
import { AuthUser } from "src/decorators/UserDecorator";
import { TypedResponse } from "src/types/apiResponses.types";
import {
  InternalError,
  NotAuthenticated,
  NotAuthorized,
} from "src/types/error.types";

import { AvailableUpdatesService } from "./available-updates.service";
import { AvailableUpdatesList, AvailableUpdatesQuery } from "./updates.types";

@Controller("/org/:org_id/updates")
export class UpdatesController {
  constructor(private readonly service: AvailableUpdatesService) {}

  @ApiTags("Updates")
  @ApiErrorDecorator({ statusCode: 401, errors: [NotAuthenticated] })
  @ApiErrorDecorator({ statusCode: 403, errors: [NotAuthorized] })
  @ApiErrorDecorator({ statusCode: 500, errors: [InternalError] })
  @APIDocTypedResponseDecorator(AvailableUpdatesList)
  @AllowOrganizationToken(OrganizationTokenScope.READ)
  @Get()
  async list(
    @AuthUser() user: AuthenticatedUser,
    @Param("org_id") orgId: string,
    @Query() query: AvailableUpdatesQuery,
  ): Promise<TypedResponse<AvailableUpdatesList>> {
    return { data: await this.service.list(orgId, user, query) };
  }
}
