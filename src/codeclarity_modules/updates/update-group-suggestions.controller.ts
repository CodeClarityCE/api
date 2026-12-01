import { Body, Controller, Get, Param, Post } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";

import { AuthenticatedUser } from "src/base_modules/auth/auth.types";
import { ApiErrorDecorator } from "src/decorators/ApiException";
import { APIDocNoDataResponseDecorator } from "src/decorators/NoDataResponse";
import { APIDocTypedManyResponseDecorator } from "src/decorators/TypedManyResponse";
import { AuthUser } from "src/decorators/UserDecorator";
import { NoDataResponse, TypedResponse } from "src/types/apiResponses.types";
import {
  InternalError,
  NotAuthenticated,
  NotAuthorized,
} from "src/types/error.types";

import { UpdateGroupSuggestionsService } from "./update-group-suggestions.service";
import {
  DismissUpdateGroupSuggestionBody,
  UpdateGroupSuggestion,
} from "./update-group-suggestions.types";

@Controller("/org/:org_id/updates/groups/suggestions")
export class UpdateGroupSuggestionsController {
  constructor(private readonly service: UpdateGroupSuggestionsService) {}

  @ApiTags("Updates")
  @APIDocTypedManyResponseDecorator(UpdateGroupSuggestion)
  @ApiErrorDecorator({ statusCode: 401, errors: [NotAuthenticated] })
  @ApiErrorDecorator({ statusCode: 403, errors: [NotAuthorized] })
  @ApiErrorDecorator({ statusCode: 500, errors: [InternalError] })
  @Get()
  async list(
    @AuthUser() user: AuthenticatedUser,
    @Param("org_id") orgId: string,
  ): Promise<TypedResponse<UpdateGroupSuggestion[]>> {
    return { data: await this.service.list(orgId, user) };
  }

  @ApiTags("Updates")
  @APIDocNoDataResponseDecorator()
  @ApiErrorDecorator({ statusCode: 401, errors: [NotAuthenticated] })
  @ApiErrorDecorator({ statusCode: 403, errors: [NotAuthorized] })
  @ApiErrorDecorator({ statusCode: 500, errors: [InternalError] })
  @Post("dismissals")
  async dismiss(
    @AuthUser() user: AuthenticatedUser,
    @Param("org_id") orgId: string,
    @Body() body: DismissUpdateGroupSuggestionBody,
  ): Promise<NoDataResponse> {
    await this.service.dismiss(orgId, user, body.key);
    return {};
  }
}
