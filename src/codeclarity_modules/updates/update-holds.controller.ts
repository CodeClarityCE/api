import {
  Body,
  Controller,
  Delete,
  Param,
  ParseUUIDPipe,
  Post,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";

import { AuthenticatedUser } from "src/base_modules/auth/auth.types";
import { ApiErrorDecorator } from "src/decorators/ApiException";
import { APIDocCreatedResponseDecorator } from "src/decorators/CrudResponse";
import { APIDocNoDataResponseDecorator } from "src/decorators/NoDataResponse";
import { AuthUser } from "src/decorators/UserDecorator";
import { CreatedResponse, NoDataResponse } from "src/types/apiResponses.types";
import {
  EntityNotFound,
  InternalError,
  NotAuthenticated,
  NotAuthorized,
} from "src/types/error.types";

import { UpdateGroupMemberHold } from "./update-groups.errors";
import { UpdateHoldsService } from "./update-holds.service";
import { CreateUpdateHoldBody } from "./update-holds.types";

@Controller("/org/:org_id/updates/holds")
export class UpdateHoldsController {
  constructor(private readonly service: UpdateHoldsService) {}

  @ApiTags("Updates")
  @APIDocCreatedResponseDecorator()
  @ApiErrorDecorator({ statusCode: 401, errors: [NotAuthenticated] })
  @ApiErrorDecorator({ statusCode: 403, errors: [NotAuthorized] })
  @ApiErrorDecorator({ statusCode: 404, errors: [EntityNotFound] })
  @ApiErrorDecorator({ statusCode: 409, errors: [UpdateGroupMemberHold] })
  @ApiErrorDecorator({ statusCode: 500, errors: [InternalError] })
  @Post()
  async create(
    @AuthUser() user: AuthenticatedUser,
    @Param("org_id") orgId: string,
    @Body() body: CreateUpdateHoldBody,
  ): Promise<CreatedResponse> {
    return { id: await this.service.create(orgId, user, body) };
  }

  @ApiTags("Updates")
  @APIDocNoDataResponseDecorator()
  @ApiErrorDecorator({ statusCode: 401, errors: [NotAuthenticated] })
  @ApiErrorDecorator({ statusCode: 403, errors: [NotAuthorized] })
  @ApiErrorDecorator({ statusCode: 404, errors: [EntityNotFound] })
  @ApiErrorDecorator({ statusCode: 500, errors: [InternalError] })
  @Delete(":hold_id")
  async lift(
    @AuthUser() user: AuthenticatedUser,
    @Param("org_id") orgId: string,
    @Param("hold_id", new ParseUUIDPipe()) holdId: string,
  ): Promise<NoDataResponse> {
    await this.service.lift(orgId, holdId, user);
    return {};
  }
}
