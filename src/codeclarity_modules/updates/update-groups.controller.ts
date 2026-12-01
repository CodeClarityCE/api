import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";

import { AuthenticatedUser } from "src/base_modules/auth/auth.types";
import { ApiErrorDecorator } from "src/decorators/ApiException";
import { APIDocCreatedResponseDecorator } from "src/decorators/CrudResponse";
import { APIDocNoDataResponseDecorator } from "src/decorators/NoDataResponse";
import { APIDocTypedManyResponseDecorator } from "src/decorators/TypedManyResponse";
import { AuthUser } from "src/decorators/UserDecorator";
import {
  CreatedResponse,
  NoDataResponse,
  TypedResponse,
} from "src/types/apiResponses.types";
import {
  EntityNotFound,
  InternalError,
  NotAuthenticated,
  NotAuthorized,
} from "src/types/error.types";

import {
  UpdateGroupNameTaken,
  UpdateGroupOverlap,
} from "./update-groups.errors";
import { UpdateGroupsService } from "./update-groups.service";
import { UpdateGroupBody, UpdateGroupView } from "./update-groups.types";

@Controller("/org/:org_id/updates/groups")
export class UpdateGroupsController {
  constructor(private readonly service: UpdateGroupsService) {}

  @ApiTags("Updates")
  @APIDocTypedManyResponseDecorator(UpdateGroupView)
  @ApiErrorDecorator({ statusCode: 401, errors: [NotAuthenticated] })
  @ApiErrorDecorator({ statusCode: 403, errors: [NotAuthorized] })
  @ApiErrorDecorator({ statusCode: 500, errors: [InternalError] })
  @Get()
  async list(
    @AuthUser() user: AuthenticatedUser,
    @Param("org_id") orgId: string,
  ): Promise<TypedResponse<UpdateGroupView[]>> {
    return { data: await this.service.list(orgId, user) };
  }

  @ApiTags("Updates")
  @APIDocCreatedResponseDecorator()
  @ApiErrorDecorator({ statusCode: 401, errors: [NotAuthenticated] })
  @ApiErrorDecorator({ statusCode: 403, errors: [NotAuthorized] })
  @ApiErrorDecorator({
    statusCode: 409,
    errors: [UpdateGroupNameTaken, UpdateGroupOverlap],
  })
  @ApiErrorDecorator({ statusCode: 500, errors: [InternalError] })
  @Post()
  async create(
    @AuthUser() user: AuthenticatedUser,
    @Param("org_id") orgId: string,
    @Body() body: UpdateGroupBody,
  ): Promise<CreatedResponse> {
    return { id: await this.service.create(orgId, user, body) };
  }

  @ApiTags("Updates")
  @APIDocNoDataResponseDecorator()
  @ApiErrorDecorator({ statusCode: 401, errors: [NotAuthenticated] })
  @ApiErrorDecorator({ statusCode: 403, errors: [NotAuthorized] })
  @ApiErrorDecorator({ statusCode: 404, errors: [EntityNotFound] })
  @ApiErrorDecorator({
    statusCode: 409,
    errors: [UpdateGroupNameTaken, UpdateGroupOverlap],
  })
  @ApiErrorDecorator({ statusCode: 500, errors: [InternalError] })
  @Patch(":group_id")
  async update(
    @AuthUser() user: AuthenticatedUser,
    @Param("org_id") orgId: string,
    @Param("group_id", new ParseUUIDPipe()) groupId: string,
    @Body() body: UpdateGroupBody,
  ): Promise<NoDataResponse> {
    await this.service.update(orgId, groupId, user, body);
    return {};
  }

  @ApiTags("Updates")
  @APIDocNoDataResponseDecorator()
  @ApiErrorDecorator({ statusCode: 401, errors: [NotAuthenticated] })
  @ApiErrorDecorator({ statusCode: 403, errors: [NotAuthorized] })
  @ApiErrorDecorator({ statusCode: 404, errors: [EntityNotFound] })
  @ApiErrorDecorator({ statusCode: 500, errors: [InternalError] })
  @Delete(":group_id")
  async delete(
    @AuthUser() user: AuthenticatedUser,
    @Param("org_id") orgId: string,
    @Param("group_id", new ParseUUIDPipe()) groupId: string,
  ): Promise<NoDataResponse> {
    await this.service.delete(orgId, groupId, user);
    return {};
  }
}
